import Foundation

/// Settings > Brand (admins): the server's product name, its replaceable
/// pictures and font files, its colors and font lists, from the gate's
/// `/__harness/api/brand` (gate.mjs `brandRoute`, gate/brand.mjs). The web's
/// section is harness-account/client.js `BrandSection`.
///
/// - `GET  __harness/api/brand`         this value (for everyone)
/// - `POST __harness/api/brand`         `{name?, colors?, fonts?}`; '' puts one back to Vertex's
/// - `PUT  __harness/api/brand/<slot>`  the body is the picture or font file
/// - `DELETE __harness/api/brand/<slot>` back to Vertex's own
/// - `GET  __harness/brand/<slot>`      the slot's picture
///
/// Every answer to a change is the whole value again.
struct ServerBrand: Equatable {
    struct Slot: Identifiable, Equatable {
        var id: String
        var label: String
        var hint: String
        /// The content types an upload may be.
        var accept: [String]
        /// Its size limit in bytes.
        var max: Int
        /// An admin's file of its own (not Vertex's, not the light slot's).
        var custom: Bool
        /// The picture it shows, `/__harness/brand/<slot>?v=<hash>`; nil when it shows nothing.
        var url: String?
        /// The content type of the picture it shows.
        var type: String?

        var isFont: Bool { id.hasPrefix("font") }
        var isDark: Bool { id.hasSuffix("-dark") }
        /// The light slot a `-dark` slot falls back to.
        var lightId: String? { isDark ? String(id.dropLast(5)) : nil }
        /// The path of its picture for `rpc.httpData` (no leading slash, no `?v=`).
        var picturePath: String { "__harness/brand/\(id)" }
        /// The hash in `url`, which changes with the picture.
        var version: String? {
            guard let url, let items = URLComponents(string: url)?.queryItems else { return nil }
            return items.first(where: { item in item.name == "v" })?.value
        }
        /// What the upload may be, said as file kinds: "SVG, PNG or WebP".
        var kinds: String {
            let names = accept.map { ServerBrand.kindName[$0] ?? $0 }
            guard names.count > 1 else { return names.first ?? "" }
            return names.dropLast().joined(separator: ", ") + " or " + names.last!
        }
        /// Takes a photo from the library (converted to PNG or JPEG first).
        var takesPhoto: Bool { accept.contains(ServerBrand.png) || accept.contains(ServerBrand.jpeg) }
    }

    /// A color (`#rrggbb`) or a font list: '' is Vertex's.
    struct Field: Identifiable, Equatable {
        var id: String
        var label: String
        var hint: String
        var value: String
    }

    var name: String
    var customName: Bool
    var defaultName: String
    /// In the order Settings shows them (gate/brand.mjs `SLOTS`).
    var slots: [Slot]
    var colors: [Field]
    var fonts: [Field]

    static let path = "__harness/api/brand"
    static let headers = UserAccess.headers
    static let nameMax = 40

    static let svg = "image/svg+xml", png = "image/png", jpeg = "image/jpeg", webp = "image/webp", ico = "image/x-icon"
    static let kindName: [String: String] = [svg: "SVG", png: "PNG", jpeg: "JPEG", webp: "WebP", ico: "ICO",
                                             "font/woff2": "WOFF2", "font/woff": "WOFF", "font/ttf": "TTF", "font/otf": "OTF"]

    /// gate/brand.mjs: the order of `SLOTS`, `COLORS` and `FONT_LISTS` (a JSON object has none here).
    static let slotOrder = ["mark", "mark-dark", "wordmark", "wordmark-dark", "logo", "logo-dark", "background",
                            "favicon", "favicon-dark", "icon", "font", "font-bold"]
    static let colorOrder = ["accent", "accentDark", "primary", "primaryDark"]
    static let fontOrder = ["text", "code"]

    /// The pictures, then the font files (as the web shows them, around the colors and fonts).
    var pictures: [Slot] { slots.filter { !$0.isFont } }
    var fontFiles: [Slot] { slots.filter(\.isFont) }
    func slot(_ id: String) -> Slot? { slots.first { $0.id == id } }

    init(_ v: JSONValue) {
        name = v["name"]?.string ?? "Vertex"
        customName = v["customName"]?.bool ?? false
        defaultName = v["defaultName"]?.string ?? "Vertex"
        let images = v["images"]?.object ?? [:]
        slots = Self.ordered(images.keys, Self.slotOrder).compactMap { id in
            guard let s = images[id] else { return nil }
            return Slot(id: id, label: s["label"]?.string ?? id, hint: s["hint"]?.string ?? "",
                        accept: (s["accept"]?.array ?? []).compactMap(\.string), max: s["max"]?.int ?? 0,
                        custom: s["custom"]?.bool ?? false, url: s["url"]?.string, type: s["type"]?.string)
        }
        colors = Self.fields(v["colors"], Self.colorOrder)
        fonts = Self.fields(v["fonts"], Self.fontOrder)
    }

    private static func fields(_ v: JSONValue?, _ order: [String]) -> [Field] {
        let o = v?.object ?? [:]
        return ordered(o.keys, order).compactMap { key in
            o[key].map { Field(id: key, label: $0["label"]?.string ?? key, hint: $0["hint"]?.string ?? "", value: $0["value"]?.string ?? "") }
        }
    }

    /// The known keys in their order, then any new one the server added, sorted.
    private static func ordered(_ keys: Dictionary<String, JSONValue>.Keys, _ order: [String]) -> [String] {
        let known = order.filter { key in keys.contains(key) }
        return known + keys.filter { key in !order.contains(key) }.sorted()
    }

    /// A color as the gate takes it: '' or `#rrggbb`.
    static func isColor(_ text: String) -> Bool {
        text.isEmpty || text.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil
    }

    /// The `#rrggbb` of a color field, as a 24-bit value.
    static func rgb(_ text: String) -> UInt32? {
        guard text.count == 7, text.hasPrefix("#") else { return nil }
        return UInt32(text.dropFirst(), radix: 16)
    }

    /// What a file is, from its first bytes, as the gate sniffs it (gate/brand.mjs `sniff`).
    static func sniff(_ data: Data) -> String? {
        let b = [UInt8](data.prefix(16))
        func ascii(_ r: Range<Int>) -> String { b.count >= r.upperBound ? String(decoding: b[r], as: UTF8.self) : "" }
        if b.starts(with: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) { return png }
        if b.starts(with: [0xff, 0xd8, 0xff]) { return jpeg }
        if ascii(0..<4) == "RIFF", ascii(8..<12) == "WEBP" { return webp }
        if b.starts(with: [0, 0, 1, 0]) { return ico }
        switch ascii(0..<4) {
        case "wOF2": return "font/woff2"
        case "wOFF": return "font/woff"
        case "OTTO": return "font/otf"
        case "true": return "font/ttf"
        default: break
        }
        if b.starts(with: [0, 1, 0, 0]) { return "font/ttf" }
        let head = String(decoding: data.prefix(4096), as: UTF8.self)
        if head.range(of: "<svg[\\s>]", options: [.regularExpression, .caseInsensitive]) != nil { return svg }
        return nil
    }

    // MARK: Requests

    @MainActor static func load(_ rpc: RPCClient) async throws -> ServerBrand {
        ServerBrand(try await rpc.http("GET", path))
    }

    /// `POST {name}`: '' puts Vertex back.
    @MainActor static func setName(_ rpc: RPCClient, _ name: String) async throws -> ServerBrand {
        ServerBrand(try await rpc.http("POST", path, json: ["name": .string(name)], headers: headers))
    }

    /// `POST {colors, fonts}`: every field given, '' for Vertex's.
    @MainActor static func setLook(_ rpc: RPCClient, colors: [String: String], fonts: [String: String]) async throws -> ServerBrand {
        let body: JSONValue = .object(["colors": .object(colors.mapValues { .string($0) }),
                                       "fonts": .object(fonts.mapValues { .string($0) })])
        return ServerBrand(try await rpc.http("POST", path, json: body, headers: headers))
    }

    /// `PUT <slot>` with the file's bytes; the gate checks what they are.
    @MainActor static func upload(_ rpc: RPCClient, slot: String, data: Data, contentType: String) async throws -> ServerBrand {
        ServerBrand(try await rpc.upload("\(path)/\(slot)", data: data, contentType: contentType, headers: headers, method: "PUT"))
    }

    /// `DELETE <slot>`: Vertex's own again.
    @MainActor static func reset(_ rpc: RPCClient, slot: String) async throws -> ServerBrand {
        ServerBrand(try await rpc.http("DELETE", "\(path)/\(slot)", headers: headers))
    }

    #if DEBUG
    /// The demo: a custom name, a custom mark and sign-in background, one color, a text font and its file.
    static var demo: ServerBrand {
        func slot(_ label: String, _ hint: String, _ accept: [String], _ max: Int, custom: Bool = false, url: Bool = true, type: String = svg) -> JSONValue {
            ["label": .string(label), "hint": .string(hint), "accept": .array(accept.map { .string($0) }), "max": .number(Double(max)),
             "custom": .bool(custom), "url": url ? .string("/__harness/brand/demo?v=demo") : .null, "type": url ? .string(type) : .null]
        }
        let pictures = [svg, png, webp], icons = [svg, png, ico], fonts = ["font/woff2", "font/woff", "font/ttf", "font/otf"]
        func field(_ label: String, _ hint: String, _ value: String = "") -> JSONValue {
            ["label": .string(label), "hint": .string(hint), "value": .string(value)]
        }
        return ServerBrand([
            "name": "Acme", "customName": true, "defaultName": "Vertex",
            "images": [
                "mark": slot("Logo mark", "Top of the sidebar and above \"New session\". Square or wide, SVG or PNG.", pictures, 1 << 20, custom: true, type: png),
                "mark-dark": slot("Logo mark, dark mode", "Leave empty to use the logo mark.", pictures, 1 << 20, type: png),
                "wordmark": slot("Name in the sidebar", "Next to the logo mark. A wide picture about 5 times as wide as it is high.", pictures, 1 << 20),
                "wordmark-dark": slot("Name in the sidebar, dark mode", "Leave empty to use the light one.", pictures, 1 << 20),
                "logo": slot("Sign-in logo", "Above \"Sign in\" on the sign-in page.", pictures, 1 << 20),
                "logo-dark": slot("Sign-in logo, dark mode", "Leave empty to use the light one.", pictures, 1 << 20),
                "background": slot("Sign-in background", "Fills the sign-in page behind the card. JPEG, PNG or WebP, 5 MB at most.", [jpeg, png, webp], 5 << 20, custom: true, type: jpeg),
                "favicon": slot("Browser tab icon", "The favicon. SVG, PNG or ICO.", icons, 512 << 10),
                "favicon-dark": slot("Browser tab icon, dark mode", "Leave empty to use the light one.", icons, 512 << 10),
                "icon": slot("App icon", "Home screen and installed app. A square PNG, 512 x 512 or larger.", [png], 2 << 20, type: png),
                "font": slot("Font file", "Regular weight, or a variable font. WOFF2, WOFF, TTF or OTF, 2 MB at most.", fonts, 2 << 20, custom: true, type: "font/woff2"),
                "font-bold": slot("Font file, bold", "Optional. Leave empty when the font file above is a variable font.", fonts, 2 << 20, url: false),
            ],
            "colors": [
                "accent": field("Accent", "Links, focus rings, info buttons and highlights.", "#d6336c"),
                "accentDark": field("Accent, dark mode", "Leave empty to use the accent."),
                "primary": field("Primary", "Main buttons and the brand text. Black in Vertex's light mode."),
                "primaryDark": field("Primary, dark mode", "Leave empty for Vertex's (near white)."),
            ],
            "fonts": [
                "text": field("Text font", "Interface and chat text. A font everyone has installed, or the font file uploaded below.", "Inter"),
                "code": field("Code font", "Code blocks and the terminal."),
            ],
        ])
    }
    #endif
}
