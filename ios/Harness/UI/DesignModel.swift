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
    /// A live artboard's HTML (a whole document or a body fragment); empty for a drawn one.
    var html: String = ""
    /// A live artboard that is a page: it lays out at any width (w and h are its size on the canvas).
    var responsive = false
    /// A live artboard's tweaks (the format's `props`).
    var tweaks: [DesignProp] = []
    /// The pictures dropped on a live artboard's slots: {slot: src}.
    var pictures: [String: String] = [:]
    /// The JSON it came from, so keys this app does not know (page, x, y) survive an edit.
    var raw: [String: JSONValue] = [:]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        name = v["name"]?.string ?? "Frame"
        w = max(1, v["w"]?.double ?? 1440)
        h = max(1, v["h"]?.double ?? 900)
        fill = v["fill"]?.string ?? "#ffffff"
        layers = (v["layers"]?.array ?? []).compactMap { DesignLayer($0) }
        let code = v["html"]?.string ?? ""
        html = code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "" : code
        responsive = v["responsive"]?.bool ?? false
        tweaks = (v["props"]?.array ?? []).compactMap { DesignProp($0) }
        pictures = (v["pictures"]?.object ?? [:]).compactMapValues { $0.string }
        raw = v.object ?? [:]
    }

    init(id: String, name: String, w: Double, h: Double) {
        self.id = id; self.name = name; self.w = w; self.h = h; fill = "#ffffff"; layers = []
    }

    /// A live artboard: drawn by its HTML in a web view, with no layers.
    var isLive: Bool { !html.isEmpty }

    /// The frame without its layers, for set_frame.
    var props: JSONValue {
        var o: [String: JSONValue] = ["id": .string(id), "name": .string(name), "w": .number(w), "h": .number(h), "fill": .string(fill)]
        if isLive { o["responsive"] = .bool(responsive) }
        return .object(o)
    }

    var json: JSONValue {
        var o = raw
        o["id"] = .string(id); o["name"] = .string(name); o["w"] = .number(w); o["h"] = .number(h); o["fill"] = .string(fill)
        o["layers"] = .array(isLive ? [] : layers.map { $0.json })
        if isLive {
            o["html"] = .string(html)
            if responsive { o["responsive"] = .bool(true) } else { o.removeValue(forKey: "responsive") }
            if tweaks.isEmpty { o.removeValue(forKey: "props") } else { o["props"] = .array(tweaks.map { $0.json }) }
            if pictures.isEmpty { o.removeValue(forKey: "pictures") } else { o["pictures"] = .object(pictures.mapValues { JSONValue.string($0) }) }
        } else {
            for k in ["html", "responsive", "props", "pictures"] { o.removeValue(forKey: k) }
        }
        return .object(o)
    }
}

/// A tweak of a live artboard, as Claude's Design props: a lever the person changes in the
/// inspector. Colours and numbers become CSS custom properties (--key), boolean and select an
/// attribute data-key on <html>, text the content of each [data-prop=key] element.
struct DesignProp: Identifiable, Equatable {
    static let types = ["color", "number", "text", "boolean", "select"]

    var key: String
    var label: String
    /// color, number, text, boolean or select.
    var type: String
    var value: JSONValue
    var options: [String] = []
    var lower: Double = 0
    var upper: Double = 100
    var step: Double = 1
    var unit: String = ""
    var raw: [String: JSONValue] = [:]
    var id: String { key }

    init?(_ v: JSONValue) {
        guard let key = v["key"]?.string, !key.isEmpty else { return nil }
        self.key = key
        label = v["label"]?.string ?? key
        let t = v["type"]?.string ?? "text"
        type = DesignProp.types.contains(t) ? t : "text"
        value = v["value"] ?? .null
        options = (v["options"]?.array ?? []).compactMap { $0.string }
        let lo = v["min"]?.double ?? 0, hi = v["max"]?.double ?? 100
        lower = Swift.min(lo, hi)
        upper = Swift.max(lo, hi)
        step = Swift.max(0.01, v["step"]?.double ?? 1)
        unit = v["unit"]?.string ?? ""
        raw = v.object ?? [:]
        if type == "select" && options.isEmpty { return nil }
    }

    var json: JSONValue {
        var o = raw
        o["key"] = .string(key); o["label"] = .string(label); o["type"] = .string(type); o["value"] = value
        return .object(o)
    }

    var number: Double { value.double ?? Double(value.string ?? "") ?? lower }
    var isOn: Bool { value.bool ?? (value.string == "true" || value.string == "on") }
    var text: String { value.string ?? DesignSystems.text(value) }

    /// A new value checked against the type, its options and its range (as design.js propValue).
    func checked(_ v: JSONValue) -> JSONValue {
        switch type {
        case "color":
            if let s = v.string, DesignColor.parse(s) != nil { return .string(s) }
            return value
        case "number":
            let n = v.double ?? Double(v.string ?? "") ?? lower
            return .number(Swift.max(lower, Swift.min(upper, n)))
        case "boolean":
            return .bool(v.bool ?? (v.string == "true" || v.string == "on"))
        case "select":
            let s = v.string ?? ""
            return .string(options.contains(s) ? s : (options.first ?? ""))
        default:
            let s = (v.string ?? DesignSystems.text(v)).replacingOccurrences(of: "\n", with: " ")
            return .string(String(s.prefix(200)))
        }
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

/// Live artboards, as artifacts/kinds/design.js draws them (artboardDoc): the artboard's HTML with,
/// first in its head, the design system's CSS, the tweaks, the pictures and the server's runtime.
/// The runtime posts {vx: "design", type: go | pick | picture | size} to its parent; in the app's
/// web view the parent is the page itself, and `bridgeScript` hands those messages to the app.
enum DesignArtboard {
    /// The runtime, as design.js ARTBOARD_(function(){var C=window.__vxArtboard||{props:[],pictures:{},edit:false};var root=document.documentElement;function send(m){m.vx="design";try{parent.postMessage(m,"*")}catch(e){}}function props(list){var vals={};(list||[]).forEach(function(p){vals[p.key]=p.value;if(p.type==="color")root.style.setProperty("--"+p.key,p.value);else if(p.type==="number")root.style.setProperty("--"+p.key,p.value+(p.unit||""));else if(p.type==="boolean")root.setAttribute("data-"+p.key,p.value?"on":"off");else if(p.type==="select")root.setAttribute("data-"+p.key,p.value);else{root.style.setProperty("--"+p.key,JSON.stringify(String(p.value)));document.querySelectorAll("[data-prop=\""+p.key+"\"]").forEach(function(el){el.textContent=p.value})}});window.vxProps=vals;try{window.dispatchEvent(new CustomEvent("vxprops",{detail:vals}))}catch(e){}}function pics(map){document.querySelectorAll("[data-picture-slot]").forEach(function(el){var s=(map||{})[el.getAttribute("data-picture-slot")];if(s){el.style.backgroundImage="url(\""+s+"\")";el.setAttribute("data-vx-filled","")}else{el.style.backgroundImage="";el.removeAttribute("data-vx-filled")}})}function slotOf(e){return e.target&&e.target.closest?e.target.closest("[data-picture-slot]"):null}document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href^=\"#artboard-\"]"):null;if(a){e.preventDefault();send({type:"go",to:decodeURIComponent(a.getAttribute("href").slice(10))});return}var s=C.edit&&slotOf(e);if(s){e.preventDefault();send({type:"pick",slot:s.getAttribute("data-picture-slot")})}},true);if(C.edit){document.addEventListener("dragover",function(e){if(slotOf(e)){e.preventDefault();slotOf(e).setAttribute("data-vx-over","")}});document.addEventListener("dragleave",function(e){var s=slotOf(e);if(s)s.removeAttribute("data-vx-over")});document.addEventListener("drop",function(e){var s=slotOf(e);if(!s)return;e.preventDefault();s.removeAttribute("data-vx-over");var f=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0];if(!f||!/^image\/(png|jpeg|gif|webp)$/.test(f.type))return;var r=new FileReader();r.onload=function(){send({type:"picture",slot:s.getAttribute("data-picture-slot"),src:r.result})};r.readAsDataURL(f)})}window.addEventListener("message",function(e){var d=e.data;if(!d||d.vx!=="design"||e.source!==parent)return;if(d.type==="props")props(d.props);if(d.type==="pictures")pics(d.pictures)});function size(){send({type:"size",h:Math.ceil(Math.max(document.documentElement.scrollHeight,document.body?document.body.scrollHeight:0))})}props(C.props);function start(){props(C.props);pics(C.pictures);size();if(window.ResizeObserver&&document.body)new ResizeObserver(size).observe(document.body)}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start()})(); (keep it the same).
    static let runtime = ##"(function(){var C=window.__vxArtboard||{props:[],pictures:{},edit:false};var root=document.documentElement;function send(m){m.vx="design";try{parent.postMessage(m,"*")}catch(e){}}function props(list){var vals={};(list||[]).forEach(function(p){vals[p.key]=p.value;if(p.type==="color")root.style.setProperty("--"+p.key,p.value);else if(p.type==="number")root.style.setProperty("--"+p.key,p.value+(p.unit||""));else if(p.type==="boolean")root.setAttribute("data-"+p.key,p.value?"on":"off");else if(p.type==="select")root.setAttribute("data-"+p.key,p.value);else{root.style.setProperty("--"+p.key,JSON.stringify(String(p.value)));document.querySelectorAll("[data-prop=\""+p.key+"\"]").forEach(function(el){el.textContent=p.value})}});window.vxProps=vals;try{window.dispatchEvent(new CustomEvent("vxprops",{detail:vals}))}catch(e){}}function pics(map){document.querySelectorAll("[data-picture-slot]").forEach(function(el){var s=(map||{})[el.getAttribute("data-picture-slot")];if(s){el.style.backgroundImage="url(\""+s+"\")";el.setAttribute("data-vx-filled","")}else{el.style.backgroundImage="";el.removeAttribute("data-vx-filled")}})}function slotOf(e){return e.target&&e.target.closest?e.target.closest("[data-picture-slot]"):null}document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href^=\"#artboard-\"]"):null;if(a){e.preventDefault();send({type:"go",to:decodeURIComponent(a.getAttribute("href").slice(10))});return}var s=C.edit&&slotOf(e);if(s){e.preventDefault();send({type:"pick",slot:s.getAttribute("data-picture-slot")})}},true);if(C.edit){document.addEventListener("dragover",function(e){if(slotOf(e)){e.preventDefault();slotOf(e).setAttribute("data-vx-over","")}});document.addEventListener("dragleave",function(e){var s=slotOf(e);if(s)s.removeAttribute("data-vx-over")});document.addEventListener("drop",function(e){var s=slotOf(e);if(!s)return;e.preventDefault();s.removeAttribute("data-vx-over");var f=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0];if(!f||!/^image\/(png|jpeg|gif|webp)$/.test(f.type))return;var r=new FileReader();r.onload=function(){send({type:"picture",slot:s.getAttribute("data-picture-slot"),src:r.result})};r.readAsDataURL(f)})}window.addEventListener("message",function(e){var d=e.data;if(!d||d.vx!=="design"||e.source!==parent)return;if(d.type==="props")props(d.props);if(d.type==="pictures")pics(d.pictures)});function size(){send({type:"size",h:Math.ceil(Math.max(document.documentElement.scrollHeight,document.body?document.body.scrollHeight:0))})}props(C.props);function start(){props(C.props);pics(C.pictures);size();if(window.ResizeObserver&&document.body)new ResizeObserver(size).observe(document.body)}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start()})();"##
    static let baseCss = ##"[data-picture-slot]{background-size:cover;background-position:center;background-repeat:no-repeat}[data-picture-slot][data-fit=contain]{background-size:contain}[data-vx-filled]{color:transparent!important}[data-vx-filled]>*{visibility:hidden}"##
    static let editCss = ##"[data-picture-slot]{cursor:copy}[data-picture-slot]:not([data-vx-filled]){outline:1.5px dashed rgba(106,79,214,.55);outline-offset:-3px}[data-vx-over]{outline:2px solid #6a4fd6!important;outline-offset:-3px}"##
    /// design.js FONT_CSS.sans.
    static let sansStack = #"-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif"#
    /// The name the bridge posts to (window.webkit.messageHandlers.vxDesign).
    static let handlerName = "vxDesign"
    /// Forwards the runtime's messages (not the props and pictures the app sends) to the app.
    static let bridgeScript = "window.addEventListener(\"message\",function(e){var d=e.data;if(!d||d.vx!==\"design\"||d.type===\"props\"||d.type===\"pictures\")return;"
        + "try{window.webkit.messageHandlers.\(handlerName).postMessage(JSON.stringify(d))}catch(x){}});"
    /// Picture slots and tweak keys, as design.js checks them.
    static let slotPattern = "^[A-Za-z0-9_-]{1,40}$"
    /// The largest picture source the server keeps (design.js MAX_SRC).
    static let maxPicture = 3_000_000

    static func isSlot(_ s: String) -> Bool { matches(s, slotPattern) }

    static func matches(_ s: String, _ pattern: String, caseless: Bool = false) -> Bool {
        guard let re = try? NSRegularExpression(pattern: pattern, options: caseless ? [.caseInsensitive] : []) else { return false }
        return re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
    }

    /// A number as JavaScript prints it (8, not 8.0).
    static func number(_ n: Double) -> String {
        n == n.rounded() && abs(n) < 1e15 ? String(Int64(n)) : String(n)
    }

    /// Text put in a <style> element: a closing tag inside it is escaped.
    static func safeStyle(_ css: String) -> String {
        guard let re = try? NSRegularExpression(pattern: "</(style)", options: [.caseInsensitive]) else { return css }
        return re.stringByReplacingMatches(in: css, range: NSRange(css.startIndex..., in: css), withTemplate: #"<\\/$1"#)
    }

    /// The design system as CSS for a live artboard: --ds-* aliases of its summary, then its own
    /// tokens.css and component CSS (`css`, from GET api/artifacts/design's designSystem).
    static func systemCss(_ system: JSONValue?) -> String {
        guard let system, system.object != nil else { return "" }
        let colors = system["colors"]?.object ?? [:]
        let known = ["background", "text", "primary", "secondary", "accent", "muted"]
        var vars: [String] = []
        for k in known + colors.keys.filter({ !known.contains($0) }).sorted() {
            if let v = colors[k]?.string { vars.append("--ds-" + k + ":" + v) }
        }
        vars.append("--ds-radius:" + number(system["radius"]?.double ?? 8) + "px")
        if let f = system["fonts"]?["heading"]?.string, !f.isEmpty { vars.append("--ds-font-heading:" + f + "," + sansStack) }
        if let f = system["fonts"]?["body"]?.string, !f.isEmpty { vars.append("--ds-font-body:" + f + "," + sansStack) }
        return ":root{" + vars.joined(separator: ";") + "}\n" + safeStyle(system["css"]?.string ?? "")
    }

    /// JSON safe inside a <script> element.
    static func jsonScript(_ v: JSONValue) -> String {
        let text = (try? v.encoded()).flatMap { String(data: $0, encoding: .utf8) } ?? "null"
        return text.replacingOccurrences(of: "<", with: "\\u003c")
            .replacingOccurrences(of: "\u{2028}", with: "\\u2028")
            .replacingOccurrences(of: "\u{2029}", with: "\\u2029")
    }

    static func propsJSON(_ props: [DesignProp]) -> JSONValue { .array(props.map { $0.json }) }
    static func picturesJSON(_ pictures: [String: String]) -> JSONValue { .object(pictures.mapValues { JSONValue.string($0) }) }

    /// The document a live artboard's web view loads. `edit` lets a picture be picked on a slot.
    static func doc(html: String, props: [DesignProp], pictures: [String: String], systemCss: String, edit: Bool) -> String {
        let config: JSONValue = .object(["props": propsJSON(props), "pictures": picturesJSON(pictures), "edit": .bool(edit)])
        let head = #"<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">"#
            + "<style data-vx-system>" + systemCss + "</style><style data-vx-base>" + baseCss + (edit ? editCss : "") + "</style>"
            + "<script>window.__vxArtboard=" + jsonScript(config) + ";" + runtime + "</script>"
        if let r = firstRange(html, #"<head(\s[^>]*)?>"#), matches(html, #"<head[\s>]"#, caseless: true) {
            return String(html[..<r.upperBound]) + head + String(html[r.upperBound...])
        }
        if let r = firstRange(html, #"<html(\s[^>]*)?>"#), matches(html, #"<html[\s>]"#, caseless: true) {
            return String(html[..<r.upperBound]) + "<head>" + head + "</head>" + String(html[r.upperBound...])
        }
        return #"<!DOCTYPE html><html lang="en"><head>"# + head + "<style>body{margin:0}</style></head><body>" + html + "</body></html>"
    }

    private static func firstRange(_ s: String, _ pattern: String) -> Range<String.Index>? {
        guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
              let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        return Range(m.range, in: s)
    }

    /// What the app sends a loaded artboard: its tweaks or its pictures, without reloading it.
    static func messageScript(_ type: String, _ json: String) -> String {
        "window.postMessage({vx:\"design\",type:\"" + type + "\"," + type + ":" + json + "},\"*\");"
    }

    /// The picture slots an artboard's HTML declares (data-picture-slot="name"), in order.
    static func pictureSlots(_ html: String) -> [String] {
        guard let re = try? NSRegularExpression(pattern: #"data-picture-slot\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, options: [.caseInsensitive]) else { return [] }
        var out: [String] = []
        for m in re.matches(in: html, range: NSRange(html.startIndex..., in: html)) {
            var name = ""
            for g in 1...3 where m.range(at: g).location != NSNotFound {
                if let r = Range(m.range(at: g), in: html) { name = String(html[r]); break }
            }
            name = name.trimmingCharacters(in: .whitespaces)
            if isSlot(name) && !out.contains(name) { out.append(name) }
        }
        return out
    }

    /// A name as a link target: lower case, runs of other characters as one dash.
    static func slug(_ s: String) -> String {
        var out = ""
        var dash = false
        for ch in s.lowercased() {
            if ch.isASCII && (ch.isLetter || ch.isNumber) { out.append(ch); dash = false }
            else if !dash { out.append("-"); dash = true }
        }
        return out
    }

    /// The artboard a prototype link (a href="#artboard-<name or id>") goes to.
    static func find(_ ref: String, in frames: [DesignFrame]) -> DesignFrame? {
        if let f = frames.first(where: { $0.id == ref }) { return f }
        if let f = frames.first(where: { $0.name == ref }) { return f }
        return frames.first(where: { slug($0.name) == ref.lowercased() })
    }

    /// A picture file as the source of a slot: a data URL, shrunk to a JPEG when it is too big.
    static func pictureSource(_ data: Data, mime: String) -> String? {
        let types = ["image/png", "image/jpeg", "image/gif", "image/webp"]
        if types.contains(mime), (data.count + 2) / 3 * 4 + 30 <= maxPicture {
            return "data:" + mime + ";base64," + data.base64EncodedString()
        }
        guard let jpeg = ImageResize.jpeg(data, maxSide: 1600) else { return nil }
        let src = "data:image/jpeg;base64," + jpeg.base64EncodedString()
        return src.count <= maxPicture ? src : nil
    }

    /// The query of GET api/artifacts/design/print: one page's artboards, or one artboard, without the automatic print dialog.
    static func printQuery(id: String, page: String?, frame: String?) -> [String: String] {
        var q = ["id": id, "auto": "0"]
        if let frame, !frame.isEmpty { q["frame"] = frame } else if let page, !page.isEmpty { q["page"] = page }
        return q
    }

    /// A new live artboard, as the web's Add menu makes them: a responsive web page or an app screen.
    static func starter(page: Bool) -> DesignFrame {
        var f = DesignFrame(id: DesignDoc.newId("f"), name: page ? "Web page" : "App screen", w: page ? 1440 : 390, h: page ? 1024 : 844)
        f.html = page ? starterPage : starterScreen
        f.responsive = page
        return f
    }

    static let starterPage = """
    <main class="page">
      <header class="top">
        <b>Brand</b>
        <nav aria-label="Main"><a href="#">Product</a><a href="#">Pricing</a><a href="#">About</a></nav>
      </header>
      <section class="hero">
        <h1>Heading</h1>
        <p>A line of text that says what this page offers.</p>
        <a class="cta" href="#">Get started</a>
      </section>
    </main>
    <style>
      body { margin: 0; font-family: var(--ds-font-body, system-ui, sans-serif); color: var(--ds-text, #1f1f1f); background: var(--ds-background, #fff); }
      .page { max-width: 1120px; margin: 0 auto; padding: 0 clamp(16px, 4vw, 48px); }
      .top { display: flex; flex-wrap: wrap; gap: 16px; align-items: center; justify-content: space-between; padding: 24px 0; }
      .top nav { display: flex; gap: 20px; }
      .top a { color: inherit; text-decoration: none; }
      .hero { padding: clamp(48px, 10vw, 120px) 0; display: grid; gap: 20px; max-width: 720px; }
      h1 { margin: 0; font: 700 clamp(40px, 6vw, 72px)/1.05 var(--ds-font-heading, system-ui, sans-serif); text-wrap: balance; }
      .hero p { margin: 0; font-size: 20px; line-height: 1.5; color: var(--ds-secondary, #555); }
      .cta { justify-self: start; display: inline-flex; align-items: center; min-height: 44px; padding: 0 20px; border-radius: var(--ds-radius, 8px); background: var(--ds-primary, #1f1f1f); color: var(--ds-background, #fff); text-decoration: none; font-weight: 600; }
    </style>

    """

    static let starterScreen = """
    <main class="screen">
      <h1>Heading</h1>
      <p>A line of text.</p>
      <button type="button">Button</button>
    </main>
    <style>
      body { margin: 0; font-family: var(--ds-font-body, system-ui, sans-serif); color: var(--ds-text, #1f1f1f); background: var(--ds-background, #fff); }
      .screen { box-sizing: border-box; width: 390px; height: 844px; padding: 24px; display: flex; flex-direction: column; gap: 16px; }
      h1 { margin: 48px 0 0; font: 700 34px/1.15 var(--ds-font-heading, system-ui, sans-serif); }
      p { margin: 0; font-size: 17px; line-height: 1.5; color: var(--ds-secondary, #555); }
      button { margin-top: auto; min-height: 50px; border: 0; border-radius: var(--ds-radius, 12px); background: var(--ds-primary, #1f1f1f); color: var(--ds-background, #fff); font: 600 17px/1 inherit; }
    </style>

    """
}

/// What a live artboard's runtime says to the app.
enum DesignLiveMessage: Equatable {
    /// A prototype link: the artboard to go to (a name or an id).
    case go(String)
    /// A picture slot clicked in the editor: pick a picture for it.
    case pick(String)
    /// A picture dropped on a slot, as a data URL.
    case picture(slot: String, src: String)

    init?(_ v: JSONValue) {
        guard v["vx"]?.string == "design", let type = v["type"]?.string else { return nil }
        switch type {
        case "go":
            guard let to = v["to"]?.string, !to.isEmpty else { return nil }
            self = .go(to)
        case "pick":
            guard let slot = v["slot"]?.string, DesignArtboard.isSlot(slot) else { return nil }
            self = .pick(slot)
        case "picture":
            guard let slot = v["slot"]?.string, DesignArtboard.isSlot(slot), let src = v["src"]?.string,
                  DesignArtboard.matches(src, "^data:image/(png|jpeg|gif|webp);base64,") else { return nil }
            self = .picture(slot: slot, src: src)
        default:
            return nil
        }
    }
}
