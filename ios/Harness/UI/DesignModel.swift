import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// The Design kind's format (artifacts/kinds/design.js), read and written natively: pages of
/// frames (artboards) of layers (`pages: [{id, name, frames}]`; older files keep their frames at
/// the top level and read as one page). Each value keeps the JSON it came from (`raw`), so keys this app does not know survive
/// an edit; `json` writes the known keys over it.
struct DesignFont: Equatable {
    var family: String = "sans"
    var size: Double = 24
    var weight: Int = 400
    var align: String = "left"
    var lineHeight: Double = 1.25
    var color: String = "#1f1f1f"
    var italic: Bool = false

    init() {}

    init(_ v: JSONValue?) {
        guard let v else { return }
        family = v["family"]?.string ?? family
        size = v["size"]?.double ?? size
        weight = v["weight"]?.int ?? weight
        align = v["align"]?.string ?? align
        lineHeight = v["lineHeight"]?.double ?? lineHeight
        color = v["color"]?.string ?? color
        italic = v["italic"]?.bool ?? false
    }

    var json: JSONValue {
        var o: [String: JSONValue] = [
            "family": .string(family), "size": .number(size), "weight": .number(Double(weight)),
            "align": .string(align), "lineHeight": .number(lineHeight), "color": .string(color),
        ]
        if italic { o["italic"] = .bool(true) }
        return .object(o)
    }

    var design: Font.Design {
        switch family {
        case "serif": return .serif
        case "mono": return .monospaced
        case "rounded": return .rounded
        default: return .default
        }
    }

    var fontWeight: Font.Weight {
        switch weight {
        case ..<200: return .ultraLight
        case ..<300: return .thin
        case ..<400: return .light
        case ..<500: return .regular
        case ..<600: return .medium
        case ..<700: return .semibold
        case ..<800: return .bold
        case ..<900: return .heavy
        default: return .black
        }
    }

    var textAlignment: TextAlignment {
        switch align {
        case "center": return .center
        case "right": return .trailing
        default: return .leading
        }
    }

    var frameAlignment: Alignment {
        switch align {
        case "center": return .top
        case "right": return .topTrailing
        default: return .topLeading
        }
    }
}

struct DesignShadow: Equatable {
    var x: Double = 0
    var y: Double = 4
    var blur: Double = 12
    var color: String = "rgba(0,0,0,0.25)"
}

struct DesignLayer: Identifiable, Equatable {
    var id: String
    var kind: String
    var name: String
    var x: Double
    var y: Double
    var w: Double
    var h: Double
    var rot: Double = 0
    var fill: String = "none"
    var stroke: String = "none"
    var strokeWidth: Double = 0
    var radius: Double = 0
    var opacity: Double = 1
    var shadow: DesignShadow?
    var text: String = ""
    var font = DesignFont()
    var src: String = ""
    var fit: String = "cover"
    var children: [DesignLayer] = []
    var hidden = false
    var locked = false
    var raw: [String: JSONValue] = [:]

    init(id: String, kind: String, name: String, x: Double, y: Double, w: Double, h: Double) {
        self.id = id; self.kind = kind; self.name = name; self.x = x; self.y = y; self.w = w; self.h = h
    }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        kind = v["kind"]?.string ?? "rect"
        name = v["name"]?.string ?? "Layer"
        x = v["x"]?.double ?? 0
        y = v["y"]?.double ?? 0
        w = v["w"]?.double ?? 100
        h = v["h"]?.double ?? 100
        rot = v["rot"]?.double ?? 0
        fill = v["fill"]?.string ?? "none"
        stroke = v["stroke"]?.string ?? "none"
        strokeWidth = v["strokeWidth"]?.double ?? 0
        radius = v["radius"]?.double ?? 0
        opacity = v["opacity"]?.double ?? 1
        if let s = v["shadow"], s.object != nil {
            shadow = DesignShadow(x: s["x"]?.double ?? 0, y: s["y"]?.double ?? 4, blur: s["blur"]?.double ?? 12, color: s["color"]?.string ?? "rgba(0,0,0,0.25)")
        }
        text = v["text"]?.string ?? ""
        font = DesignFont(v["font"])
        src = v["src"]?.string ?? ""
        fit = v["fit"]?.string ?? "cover"
        children = (v["children"]?.array ?? []).compactMap { DesignLayer($0) }
        hidden = v["hidden"]?.bool ?? false
        locked = v["locked"]?.bool ?? false
        raw = v.object ?? [:]
    }

    var json: JSONValue {
        var o = raw
        o["id"] = .string(id); o["kind"] = .string(kind); o["name"] = .string(name)
        o["x"] = .number(x); o["y"] = .number(y); o["w"] = .number(w); o["h"] = .number(h)
        o["rot"] = .number(rot); o["fill"] = .string(fill); o["stroke"] = .string(stroke)
        o["strokeWidth"] = .number(strokeWidth); o["radius"] = .number(radius); o["opacity"] = .number(opacity)
        if let s = shadow {
            o["shadow"] = .object(["x": .number(s.x), "y": .number(s.y), "blur": .number(s.blur), "color": .string(s.color)])
        } else {
            o.removeValue(forKey: "shadow")
        }
        if kind == "text" { o["text"] = .string(text); o["font"] = font.json }
        if kind == "image" { o["src"] = .string(src); o["fit"] = .string(fit) }
        if kind == "group" { o["children"] = .array(children.map { $0.json }) }
        if hidden { o["hidden"] = .bool(true) } else { o.removeValue(forKey: "hidden") }
        if locked { o["locked"] = .bool(true) } else { o.removeValue(forKey: "locked") }
        return .object(o)
    }

    static func make(_ kind: String, in frame: DesignFrame) -> DesignLayer {
        let w: Double = kind == "text" ? min(frame.w * 0.8, 320) : min(frame.w, frame.h) * 0.3
        let h: Double = kind == "text" ? 48 : (kind == "line" ? 0 : w)
        let names: [String: String] = ["rect": "Rectangle", "ellipse": "Ellipse", "text": "Text", "line": "Line", "image": "Image"]
        var l = DesignLayer(id: DesignDoc.newId("l"), kind: kind, name: names[kind] ?? "Layer",
                            x: ((frame.w - w) / 2).rounded(), y: ((frame.h - max(h, 1)) / 2).rounded(), w: w.rounded(), h: h.rounded())
        switch kind {
        case "rect", "ellipse": l.fill = "#d9d9d9"
        case "line": l.stroke = "#1f1f1f"; l.strokeWidth = 2
        case "text": l.text = "Text"; l.font.size = 32
        default: break
        }
        return l
    }
}

struct DesignFrame: Identifiable, Equatable {
    var id: String
    var name: String
    var w: Double
    var h: Double
    var fill: String
    var layers: [DesignLayer]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        name = v["name"]?.string ?? "Frame"
        w = max(1, v["w"]?.double ?? 1440)
        h = max(1, v["h"]?.double ?? 900)
        fill = v["fill"]?.string ?? "#ffffff"
        layers = (v["layers"]?.array ?? []).compactMap { DesignLayer($0) }
    }

    init(id: String, name: String, w: Double, h: Double) {
        self.id = id; self.name = name; self.w = w; self.h = h; fill = "#ffffff"; layers = []
    }

    /// The frame without its layers, for set_frame.
    var props: JSONValue {
        .object(["id": .string(id), "name": .string(name), "w": .number(w), "h": .number(h), "fill": .string(fill)])
    }

    var json: JSONValue {
        .object(["id": .string(id), "name": .string(name), "w": .number(w), "h": .number(h), "fill": .string(fill), "layers": .array(layers.map { $0.json })])
    }
}

/// A page of the canvas: its artboards.
struct DesignPage: Identifiable, Equatable {
    var id: String
    var name: String
    var frames: [DesignFrame]

    init(id: String, name: String, frames: [DesignFrame]) {
        self.id = id; self.name = name; self.frames = frames
    }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        name = v["name"]?.string ?? "Page"
        frames = (v["frames"]?.array ?? []).compactMap { DesignFrame($0) }
    }

    /// The pages of a design's JSON, and whether they were read from the older single-page form.
    static func read(_ design: JSONValue) -> (pages: [DesignPage], legacy: Bool) {
        var list = (design["pages"]?.array ?? []).compactMap { DesignPage($0) }
        let flat = design["frames"]?.array ?? []
        if !list.isEmpty {
            // The route sends pages as {id, name} and the artboards flat, each naming its page.
            for v in flat {
                guard let frame = DesignFrame(v) else { continue }
                let pid = v["page"]?.string ?? list[0].id
                if let i = list.firstIndex(where: { $0.id == pid }) { list[i].frames.append(frame) } else { list[0].frames.append(frame) }
            }
            return (list, false)
        }
        let frames = flat.compactMap { DesignFrame($0) }
        return ([DesignPage(id: "page1", name: "Page 1", frames: frames)], true)
    }
}

/// A frame size, as Claude's Design offers them.
struct DesignPreset: Identifiable {
    var key: String
    var name: String
    var w: Double
    var h: Double
    var id: String { key }
    var title: String { "\(name)  \(Int(w)) \u{00d7} \(Int(h))" }
}

/// One line of the Layers list.
struct DesignRow: Identifiable {
    var layer: DesignLayer
    var depth: Int
    var id: String { layer.id }
}

enum DesignDoc {
    /// The artboard sizes of "Add an artboard".
    static let presets: [DesignPreset] = [
        DesignPreset(key: "desktop", name: "Desktop", w: 1440, h: 1024), DesignPreset(key: "tablet", name: "Tablet", w: 834, h: 1194),
        DesignPreset(key: "phone", name: "Phone", w: 390, h: 844), DesignPreset(key: "slide", name: "Slide", w: 1920, h: 1080),
        DesignPreset(key: "square", name: "Square post", w: 1080, h: 1080), DesignPreset(key: "story", name: "Story", w: 1080, h: 1920),
        DesignPreset(key: "a4", name: "A4", w: 794, h: 1123),
    ]

    static func newId(_ prefix: String) -> String {
        let hex = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        return prefix + String(hex.prefix(10))
    }

    /// Changes the layer with this id, wherever it is in the tree; false when it is not there.
    @discardableResult
    static func update(_ list: inout [DesignLayer], id: String, _ change: (inout DesignLayer) -> Void) -> Bool {
        for i in list.indices {
            if list[i].id == id { change(&list[i]); return true }
            if !list[i].children.isEmpty, update(&list[i].children, id: id, change) { return true }
        }
        return false
    }

    static func find(_ list: [DesignLayer], id: String) -> DesignLayer? {
        for l in list {
            if l.id == id { return l }
            if let found = find(l.children, id: id) { return found }
        }
        return nil
    }

    @discardableResult
    static func remove(_ list: inout [DesignLayer], id: String) -> Bool {
        if let i = list.firstIndex(where: { $0.id == id }) { list.remove(at: i); return true }
        for i in list.indices where !list[i].children.isEmpty {
            if remove(&list[i].children, id: id) { return true }
        }
        return false
    }

    /// The id of the group holding this layer, or nil at the top of the frame.
    static func parent(_ list: [DesignLayer], of id: String) -> String? {
        for l in list where !l.children.isEmpty {
            if l.children.contains(where: { $0.id == id }) { return l.id }
            if let p = parent(l.children, of: id) { return p }
        }
        return nil
    }

    /// The layers in drawing order, flattened with their depth, top-most first (the Layers list).
    static func rows(_ list: [DesignLayer], depth: Int = 0) -> [DesignRow] {
        var out: [DesignRow] = []
        for l in list.reversed() {
            out.append(DesignRow(layer: l, depth: depth))
            if !l.children.isEmpty { out.append(contentsOf: rows(l.children, depth: depth + 1)) }
        }
        return out
    }
}

/// Colours as the format writes them: #rgb, #rrggbb, #rrggbbaa, rgb(), rgba() or none.
enum DesignColor {
    static func parse(_ s: String) -> Color? {
        let t = s.trimmingCharacters(in: .whitespaces).lowercased()
        if t.isEmpty || t == "none" || t == "transparent" { return nil }
        if t.hasPrefix("#") {
            var hex = String(t.dropFirst())
            if hex.count == 3 || hex.count == 4 { hex = hex.map { "\($0)\($0)" }.joined() }
            guard hex.count == 6 || hex.count == 8, let v = UInt64(hex, radix: 16) else { return nil }
            let r, g, b, a: Double
            if hex.count == 8 {
                r = Double((v >> 24) & 0xff) / 255; g = Double((v >> 16) & 0xff) / 255; b = Double((v >> 8) & 0xff) / 255; a = Double(v & 0xff) / 255
            } else {
                r = Double((v >> 16) & 0xff) / 255; g = Double((v >> 8) & 0xff) / 255; b = Double(v & 0xff) / 255; a = 1
            }
            return Color(.sRGB, red: r, green: g, blue: b, opacity: a)
        }
        if t.hasPrefix("rgb") {
            guard let open = t.firstIndex(of: "("), let close = t.firstIndex(of: ")"), open < close else { return nil }
            let parts = t[t.index(after: open)..<close].split(separator: ",").map { Double($0.trimmingCharacters(in: .whitespaces)) ?? 0 }
            guard parts.count >= 3 else { return nil }
            let a: Double = parts.count > 3 ? parts[3] : 1
            return Color(.sRGB, red: parts[0] / 255, green: parts[1] / 255, blue: parts[2] / 255, opacity: a)
        }
        return nil
    }

    /// A SwiftUI colour as #rrggbb (or #rrggbbaa when it is see-through).
    static func hex(_ c: Color) -> String {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 1
        #if os(macOS)
        if let n = NSColor(c).usingColorSpace(.sRGB) { r = n.redComponent; g = n.greenComponent; b = n.blueComponent; a = n.alphaComponent }
        #else
        _ = UIColor(c).getRed(&r, green: &g, blue: &b, alpha: &a)
        #endif
        let to = { (v: CGFloat) -> String in String(format: "%02x", Int((max(0, min(1, v)) * 255).rounded())) }
        return "#" + to(r) + to(g) + to(b) + (a < 0.999 ? to(a) : "")
    }
}
