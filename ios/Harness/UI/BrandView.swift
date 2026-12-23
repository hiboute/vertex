#if os(iOS)
import CoreText
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import WebKit

/// Settings > Brand (admins), as the web's section (harness-account
/// `BrandSection`): the product name, every picture slot with its preview,
/// upload and reset, the colors and font lists, then the font files. The theme
/// for everyone is its own page, linked from here.
@MainActor
struct BrandView: View {
    @Environment(HarnessStore.self) private var store
    @State private var brand: ServerBrand?
    @State private var loadError: String?
    @State private var note: String?
    @State private var noteIsError = false
    @State private var busy = false
    @State private var nameDraft = ""
    @State private var colorDrafts: [String: String] = [:]
    @State private var fontDrafts: [String: String] = [:]
    /// The slot a file or photo is being picked for.
    @State private var target: ServerBrand.Slot?
    @State private var importing = false
    @State private var pickingPhoto = false
    @State private var photo: PhotosPickerItem?
    @State private var resetting: ServerBrand.Slot?

    var body: some View {
        PageList {
            Group {
                Section {
                    Text("The name, pictures, colors and fonts everyone sees on this server: the sidebar, the sign-in page, browser tabs and the installed web app. An empty slot shows Vertex's own. Changes show for everyone on their next page load.")
                        .font(Typo.footnote).foregroundStyle(Theme.secondary)
                    NavigationLink { ThemeForEveryoneView() } label: { Label("Theme for everyone", systemImage: "paintpalette") }
                        .accessibilityIdentifier("brand.theme")
                }
                if let note {
                    Section {
                        Text(note).font(Typo.footnote).foregroundStyle(noteIsError ? Theme.danger : Theme.secondary)
                            .accessibilityIdentifier("brand.note")
                    }
                }
                if let brand {
                    nameSection(brand)
                    Section {
                        ForEach(brand.pictures) { slotRow($0, in: brand) }
                    } header: {
                        Text("Pictures")
                    }
                    colorsSection(brand)
                    fontsSection(brand)
                    Section {
                        ForEach(brand.fontFiles) { slotRow($0, in: brand) }
                    } header: {
                        Text("Font files")
                    } footer: {
                        Text("The iPhone, iPad and Mac apps keep their own icon and start screen.")
                    }
                } else if let loadError {
                    Section { Text(loadError).foregroundStyle(Theme.danger) }
                } else {
                    Section { HStack { Spacer(); ProgressView(); Spacer() } }
                }
            }
            .dsRows()
        }
        .dsGroupedList()
        .navigationTitle("Brand").navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .pageActions(refresh: { await load() })
        .task { await load() }
        .fileImporter(isPresented: $importing, allowedContentTypes: target.map(Self.fileTypes) ?? [.item]) { result in
            guard let slot = target else { return }
            switch result {
            case .success(let url): Task { await uploadFile(url, to: slot) }
            case .failure(let e): say(e.localizedDescription, error: true)
            }
        }
        .photosPicker(isPresented: $pickingPhoto, selection: $photo, matching: .images)
        .onChange(of: photo) { _, item in
            guard let item, let slot = target else { return }
            photo = nil
            Task { await uploadPhoto(item, to: slot) }
        }
        .confirmationDialog("Use Vertex's picture?", isPresented: Binding(get: { resetting != nil }, set: { if !$0 { resetting = nil } }),
                            titleVisibility: .visible, presenting: resetting) { slot in
            Button("Use Vertex's", role: .destructive) {
                Task { await run({ try await ServerBrand.reset(store.rpc, slot: slot.id) }) { _ in "\(slot.label) is Vertex's again." } }
            }
        } message: { slot in
            Text("\(slot.label) goes back to Vertex's own for everyone.")
        }
    }

    // MARK: Name

    private func nameSection(_ brand: ServerBrand) -> some View {
        Section {
            TextField(brand.defaultName, text: $nameDraft)
                .textInputAutocapitalization(.words)
                .autocorrectionDisabled()
                .onChange(of: nameDraft) { _, text in
                    if text.count > ServerBrand.nameMax { nameDraft = String(text.prefix(ServerBrand.nameMax)) }
                }
                .accessibilityLabel("Product name")
                .accessibilityIdentifier("brand.name")
            Button("Save") {
                let value = nameDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                Task { await run({ try await ServerBrand.setName(store.rpc, value) }) { "The name is now \($0.name)." } }
            }
            .buttonStyle(.dsPrimary)
            .disabled(busy || nameDraft.trimmingCharacters(in: .whitespacesAndNewlines) == (brand.customName ? brand.name : ""))
            .accessibilityIdentifier("brand.saveName")
        } header: {
            Text("Product name")
        } footer: {
            Text("Shown in window titles, on the installed web app and in the agent's \"powered by\" line. Leave empty for \(brand.defaultName).")
        }
    }

    // MARK: Pictures and font files

    private func slotRow(_ slot: ServerBrand.Slot, in brand: ServerBrand) -> some View {
        let light = slot.lightId.flatMap { brand.slot($0) }
        return VStack(alignment: .leading, spacing: Space.s) {
            HStack(alignment: .center, spacing: Space.m) {
                BrandSlotPreview(slot: slot, lightIsCustom: light?.custom == true)
                VStack(alignment: .leading, spacing: Space.xxs) {
                    HStack(spacing: Space.xs) {
                        Text(slot.label).font(Typo.callout).foregroundStyle(Theme.ink)
                        chip(slot.custom ? "Custom" : light?.custom == true ? "Same as light" : "Vertex", strong: slot.custom)
                    }
                    Text(slot.hint).font(Typo.caption).foregroundStyle(Theme.secondary)
                }
            }
            HStack(spacing: Space.l) {
                if slot.takesPhoto {
                    Menu {
                        Button { pick(slot, photo: true) } label: { Label("Choose a photo", systemImage: "photo.on.rectangle") }
                        Button { pick(slot, photo: false) } label: { Label("Choose a file", systemImage: "folder") }
                    } label: {
                        Text(slot.custom ? "Replace" : "Upload").font(Typo.callout)
                    }
                    .accessibilityIdentifier("brand.upload.\(slot.id)")
                } else {
                    Button(slot.custom ? "Replace" : "Upload") { pick(slot, photo: false) }
                        .font(Typo.callout)
                        .accessibilityIdentifier("brand.upload.\(slot.id)")
                }
                if slot.custom {
                    Button("Use Vertex's", role: .destructive) { resetting = slot }
                        .font(Typo.callout)
                        .accessibilityIdentifier("brand.reset.\(slot.id)")
                }
                Spacer()
            }
            .buttonStyle(.borderless)
            .disabled(busy)
        }
        .padding(.vertical, Space.xs)
        .accessibilityIdentifier("brand.slot.\(slot.id)")
    }

    private func chip(_ text: String, strong: Bool) -> some View {
        Text(text).font(Typo.micro)
            .foregroundStyle(strong ? Theme.accentText : Theme.tertiary)
            .padding(.horizontal, 6).padding(.vertical, 1)
            .background(strong ? Theme.accentTint : Color.clear, in: Capsule())
    }

    private func pick(_ slot: ServerBrand.Slot, photo: Bool) {
        target = slot
        if photo { pickingPhoto = true } else { importing = true }
    }

    /// The file kinds a slot takes, for the file picker; any file when none is known (fonts).
    static func fileTypes(_ slot: ServerBrand.Slot) -> [UTType] {
        if slot.isFont { return [.font, .data] }
        let types = slot.accept.compactMap { UTType(mimeType: $0) }
        return types.isEmpty ? [.item] : types
    }

    private func uploadFile(_ url: URL, to slot: ServerBrand.Slot) async {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { say("That file could not be read.", error: true); return }
        await upload(data, to: slot)
    }

    private func uploadPhoto(_ item: PhotosPickerItem, to slot: ServerBrand.Slot) async {
        guard let raw = try? await item.loadTransferable(type: Data.self) else { say("That photo could not be read.", error: true); return }
        // A photo the slot takes as it is; otherwise PNG (JPEG for the large sign-in background).
        if let type = ServerBrand.sniff(raw), slot.accept.contains(type), raw.count <= slot.max {
            await upload(raw, to: slot)
            return
        }
        let wantsJPEG = slot.accept.contains(ServerBrand.jpeg) && (slot.id == "background" || !slot.accept.contains(ServerBrand.png))
        let converted = wantsJPEG ? ImageResize.jpeg(raw, maxSide: 2560) : BrandPhoto.png(raw, maxSide: 1024)
        guard let converted else { say("That photo could not be read.", error: true); return }
        await upload(converted, to: slot)
    }

    private func upload(_ data: Data, to slot: ServerBrand.Slot) async {
        if slot.max > 0, data.count > slot.max {
            say("Too large: \(slot.label) takes \(ByteCountFormatter.string(fromByteCount: Int64(slot.max), countStyle: .file)) at most.", error: true)
            return
        }
        guard let type = ServerBrand.sniff(data), slot.accept.contains(type) else {
            say("\(slot.label) takes \(slot.kinds).", error: true)
            return
        }
        await run({ try await ServerBrand.upload(store.rpc, slot: slot.id, data: data, contentType: type) }) { _ in "\(slot.label) replaced." }
    }

    // MARK: Colors and fonts

    private func colorsSection(_ brand: ServerBrand) -> some View {
        Section {
            ForEach(brand.colors) { field in
                let text = colorDrafts[field.id] ?? ""
                VStack(alignment: .leading, spacing: Space.xs) {
                    HStack(spacing: Space.m) {
                        ColorPicker(selection: colorBinding(field.id), supportsOpacity: false) { EmptyView() }
                            .labelsHidden()
                            .opacity(text.isEmpty ? 0.4 : 1)
                            .accessibilityLabel("Pick \(field.label)")
                        TextField("#rrggbb", text: Binding(get: { colorDrafts[field.id] ?? "" },
                                                            set: { colorDrafts[field.id] = String($0.prefix(7)) }))
                            .font(Typo.code)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .frame(width: 110)
                            .accessibilityLabel(field.label)
                            .accessibilityIdentifier("brand.color.\(field.id)")
                        VStack(alignment: .leading, spacing: Space.xxs) {
                            Text(field.label).font(Typo.callout).foregroundStyle(Theme.ink)
                            Text(field.hint).font(Typo.caption).foregroundStyle(Theme.secondary)
                        }
                    }
                    if !ServerBrand.isColor(text.trimmingCharacters(in: .whitespaces)) {
                        Text("Write a color as #rrggbb.").font(Typo.caption).foregroundStyle(Theme.danger)
                    }
                }
            }
        } header: {
            Text("Colors")
        } footer: {
            Text("Write a color as #rrggbb, or pick one. Empty keeps Vertex's. Button text turns black or white by itself.")
        }
    }

    private func fontsSection(_ brand: ServerBrand) -> some View {
        Section {
            ForEach(brand.fonts) { field in
                VStack(alignment: .leading, spacing: Space.xs) {
                    Text(field.label).font(Typo.callout).foregroundStyle(Theme.ink)
                    TextField(field.id == "code" ? "JetBrains Mono" : "Inter",
                              text: Binding(get: { fontDrafts[field.id] ?? "" }, set: { fontDrafts[field.id] = $0 }))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityLabel(field.label)
                        .accessibilityIdentifier("brand.font.\(field.id)")
                    Text(field.hint).font(Typo.caption).foregroundStyle(Theme.secondary)
                }
            }
            Button("Save colors and fonts") { Task { await saveLook(brand) } }
                .buttonStyle(.dsPrimary)
                .disabled(busy || !lookIsValid || !lookChanged(brand))
                .accessibilityIdentifier("brand.saveLook")
        } header: {
            Text("Fonts")
        } footer: {
            Text("Comma-separated font names, before the usual fonts. A font someone chose in Settings > General still comes first for them. Upload a font file below to use it as the text font.")
        }
    }

    private func colorBinding(_ key: String) -> Binding<Color> {
        Binding(get: {
            ServerBrand.rgb(colorDrafts[key] ?? "").map { Color(hex: $0) } ?? Color(hex: 0x808080)
        }, set: { color in
            if let hex = BrandPhoto.hex(of: color) { colorDrafts[key] = hex }
        })
    }

    private var lookIsValid: Bool {
        colorDrafts.values.allSatisfy { ServerBrand.isColor($0.trimmingCharacters(in: .whitespaces)) }
    }

    private func lookChanged(_ brand: ServerBrand) -> Bool {
        brand.colors.contains { ($0.value) != (colorDrafts[$0.id] ?? "").trimmingCharacters(in: .whitespaces).lowercased() }
            || brand.fonts.contains { $0.value != (fontDrafts[$0.id] ?? "").trimmingCharacters(in: .whitespaces) }
    }

    private func saveLook(_ brand: ServerBrand) async {
        var colors: [String: String] = [:], fonts: [String: String] = [:]
        for f in brand.colors { colors[f.id] = (colorDrafts[f.id] ?? "").trimmingCharacters(in: .whitespaces) }
        for f in brand.fonts { fonts[f.id] = (fontDrafts[f.id] ?? "").trimmingCharacters(in: .whitespaces) }
        await run({ try await ServerBrand.setLook(store.rpc, colors: colors, fonts: fonts) }) { _ in "Colors and fonts saved." }
    }

    // MARK: Loading and changes

    private func load() async {
        #if DEBUG
        if Demo.isOn { take(.demo); return }
        #endif
        do {
            take(try await ServerBrand.load(store.rpc))
            loadError = nil
        } catch let e {
            if brand == nil { loadError = "The brand could not be read. Try again in a moment. (\(e.localizedDescription))" }
            else { say(e.localizedDescription, error: true) }
        }
    }

    /// The server's answer: drafts follow what changed there, and keep what was not saved otherwise.
    private func take(_ next: ServerBrand) {
        let before = brand
        brand = next
        if before == nil || before?.name != next.name || before?.customName != next.customName {
            nameDraft = next.customName ? next.name : ""
        }
        if before == nil || before?.colors != next.colors || before?.fonts != next.fonts {
            colorDrafts = Dictionary(uniqueKeysWithValues: next.colors.map { ($0.id, $0.value) })
            fontDrafts = Dictionary(uniqueKeysWithValues: next.fonts.map { ($0.id, $0.value) })
        }
    }

    private func run(_ call: @escaping () async throws -> ServerBrand, said: @escaping (ServerBrand) -> String) async {
        busy = true
        defer { busy = false }
        #if DEBUG
        if Demo.isOn, let brand { say(said(brand), error: false); return }
        #endif
        do {
            let out = try await call()
            take(out)
            say(said(out), error: false)
        } catch let e {
            say(e.localizedDescription, error: true)
        }
    }

    private func say(_ text: String, error: Bool) {
        note = text
        noteIsError = error
    }
}

/// A slot's picture on a light or dark tile, as the web shows it; "Aa" in the font for a font file.
@MainActor
private struct BrandSlotPreview: View {
    @Environment(HarnessStore.self) private var store
    let slot: ServerBrand.Slot
    /// A `-dark` slot whose light slot is the admin's: it shows that one, as it is.
    var lightIsCustom = false
    @State private var shown: Shown?

    enum Shown {
        case image(UIImage)
        case svg(String)
        case font(Font)
    }

    var body: some View {
        RoundedRectangle(cornerRadius: Radius.sm)
            .fill(Color(hex: slot.isDark ? 0x151517 : 0xFFFFFF))
            .overlay { content.padding(slot.id == "background" ? 0 : 6) }
            .clipShape(RoundedRectangle(cornerRadius: Radius.sm))
            .overlay { RoundedRectangle(cornerRadius: Radius.sm).strokeBorder(Theme.hairline) }
            .frame(width: 96, height: 56)
            .environment(\.colorScheme, slot.isDark ? .dark : .light)
            .task(id: slot.url ?? "") { await load() }
            .accessibilityHidden(true)
    }

    private var ink: Color { Color(hex: slot.isDark ? 0xF9FAFB : 0x0F1115) }

    @ViewBuilder private var content: some View {
        if slot.isFont {
            if slot.url == nil {
                Text("None").font(Typo.caption).foregroundStyle(Color(hex: 0x81858C))
            } else if case .font(let font)? = shown {
                Text("Aa").font(font).foregroundStyle(ink)
            } else {
                Text("Aa").font(.system(size: 26, weight: slot.id == "font-bold" ? .bold : .regular)).foregroundStyle(ink)
            }
        } else if slot.url == nil {
            Text("None").font(Typo.caption).foregroundStyle(Color(hex: 0x81858C))
        } else {
            switch shown {
            case .image(let image)?:
                Image(uiImage: image).resizable()
                    .aspectRatio(contentMode: slot.id == "background" ? .fill : .fit)
            case .svg(let text)?:
                BrandSVGView(svg: text, color: slot.isDark ? "#f9fafb" : "#0f1115",
                             invert: slot.isDark && !slot.custom && !lightIsCustom)
                    .allowsHitTesting(false)
            case .font?, nil:
                demoOrProgress
            }
        }
    }

    @ViewBuilder private var demoOrProgress: some View {
        #if DEBUG
        if Demo.isOn {
            if slot.id == "background" {
                LinearGradient(colors: [Color(hex: 0xD6336C), Color(hex: 0x4176E6)], startPoint: .topLeading, endPoint: .bottomTrailing)
            } else {
                HarnessMark(size: 30, color: ink, builtIn: true)
            }
        } else {
            ProgressView()
        }
        #else
        ProgressView()
        #endif
    }

    private func load() async {
        #if DEBUG
        if Demo.isOn { return }
        #endif
        guard slot.url != nil else { shown = nil; return }
        guard let answer = try? await store.rpc.httpData("GET", slot.picturePath, timeout: 30) else { return }
        let data = answer.data
        let kind = slot.type ?? answer.contentType
        if slot.isFont {
            shown = BrandPhoto.font(data, size: 26).map { .font($0) }
        } else if kind.contains("svg") {
            shown = .svg(String(decoding: data, as: UTF8.self))
        } else if let image = await ImageResize.thumbnail(data, maxSide: slot.id == "background" ? 400 : 200) {
            shown = .image(image)
        }
    }
}

/// An SVG the gate checked (no script, nothing loaded from elsewhere), drawn in a small web
/// view that does not scroll: no base URL, a private data store.
private struct BrandSVGView: UIViewRepresentable {
    var svg: String
    /// `currentColor` of the drawing.
    var color: String
    /// Vertex's own light drawing on a dark tile, as the web shows it.
    var invert: Bool

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let web = WKWebView(frame: .zero, configuration: config)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.loadHTMLString(page, baseURL: nil)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    private var page: String {
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
            + "<style>html,body{margin:0;padding:0;height:100%;background:transparent;color:\(color);overflow:hidden}"
            + "body{display:flex;align-items:center;justify-content:center}"
            + "svg{display:block;width:100%;height:100%\(invert ? ";filter:invert(1)" : "")}</style></head><body>"
            + svg + "</body></html>"
    }
}

/// Small conversions of the Brand page.
enum BrandPhoto {
    /// A photo as PNG, its longest side at most `maxSide` pixels, upright.
    static func png(_ data: Data, maxSide: CGFloat) -> Data? {
        guard let img = UIImage(data: data) else { return nil }
        let scale = min(1, maxSide / max(img.size.width, img.size.height))
        let size = CGSize(width: (img.size.width * scale).rounded(), height: (img.size.height * scale).rounded())
        let fmt = UIGraphicsImageRendererFormat.default()
        fmt.scale = 1
        return UIGraphicsImageRenderer(size: size, format: fmt).image { _ in img.draw(in: CGRect(origin: .zero, size: size)) }.pngData()
    }

    /// A font file's face at `size`, without installing it; nil when Core Text cannot read it.
    static func font(_ data: Data, size: CGFloat) -> Font? {
        guard let provider = CGDataProvider(data: data as CFData), let cg = CGFont(provider) else { return nil }
        return Font(CTFontCreateWithGraphicsFont(cg, size, nil, nil))
    }

    /// A color as #rrggbb (sRGB).
    static func hex(of color: Color) -> String? {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a) else { return nil }
        let v = [r, g, b].map { Int((max(0, min(1, $0)) * 255).rounded()) }
        return String(format: "#%02x%02x%02x", v[0], v[1], v[2])
    }
}
#endif
