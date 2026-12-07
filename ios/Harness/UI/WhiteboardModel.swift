import SwiftUI

// The Whiteboard format (artifacts/kinds/whiteboard.js) on iPhone, iPad and Mac: items read from
// and written back to JSON, the palette, and the geometry the server uses for arrows.

/// One end of an arrow: an item it holds on to, or a point of the board.
enum WBEnd: Equatable {
    case item(String)
    case point(CGPoint)

    init?(_ v: JSONValue?) {
        guard let v else { return nil }
        if let s = v.string { self = .item(s); return }
        if let x = v["x"]?.double, let y = v["y"]?.double { self = .point(CGPoint(x: x, y: y)); return }
        return nil
    }

    var json: JSONValue {
        switch self {
        case .item(let id): return .string(id)
        case .point(let p): return .object(["x": .number(WBGeometry.round(p.x)), "y": .number(WBGeometry.round(p.y))])
        }
    }

    var itemId: String? {
        if case .item(let id) = self { return id }
        return nil
    }
}

/// One item of a board.
struct WBItem: Identifiable, Equatable {
    var id: String
    var kind: String
    var x: Double = 0
    var y: Double = 0
    var w: Double = 200
    var h: Double = 200
    var rot: Double = 0
    var text: String = ""
    var color: String = "yellow"
    var stroke: Double = 2
    var size: Double = 20
    var points: [CGPoint] = []
    var from: WBEnd?
    var to: WBEnd?
    var src: String = ""
    var z: Double = 0

    init(id: String, kind: String) {
        self.id = id
        self.kind = kind
        self.color = WBPalette.defaultColor(kind)
        let s = WBPalette.defaultSize(kind)
        self.w = s.width
        self.h = s.height
        self.stroke = kind == "pen" ? 3 : 2
    }

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string, let kind = v["kind"]?.string else { return nil }
        self.id = id
        self.kind = kind
        x = v["x"]?.double ?? 0
        y = v["y"]?.double ?? 0
        w = v["w"]?.double ?? 1
        h = v["h"]?.double ?? 1
        rot = v["rot"]?.double ?? 0
        text = v["text"]?.string ?? ""
        color = v["color"]?.string ?? WBPalette.defaultColor(kind)
        stroke = v["stroke"]?.double ?? 2
        size = v["size"]?.double ?? 20
        src = v["src"]?.string ?? ""
        z = v["z"]?.double ?? 0
        from = WBEnd(v["from"])
        to = WBEnd(v["to"])
        var pts: [CGPoint] = []
        for p in v["points"]?.array ?? [] {
            if let px = p[0]?.double, let py = p[1]?.double { pts.append(CGPoint(x: px, y: py)) }
        }
        points = pts
    }

    var json: JSONValue {
        var o: [String: JSONValue] = ["id": .string(id), "kind": .string(kind), "text": .string(text), "color": .string(color), "z": .number(z)]
        if kind == "arrow" {
            o["from"] = (from ?? .point(.zero)).json
            o["to"] = (to ?? .point(CGPoint(x: 120, y: 0))).json
        } else {
            o["x"] = .number(WBGeometry.round(x))
            o["y"] = .number(WBGeometry.round(y))
            o["w"] = .number(WBGeometry.round(w))
            o["h"] = .number(WBGeometry.round(h))
            if rot != 0 { o["rot"] = .number(rot) }
        }
        if ["rect", "ellipse", "diamond", "arrow", "line", "pen", "frame"].contains(kind) { o["stroke"] = .number(stroke) }
        if kind == "text" { o["size"] = .number(size) }
        if kind == "pen" || kind == "line" {
            o["points"] = .array(points.map { p in JSONValue.array([.number(WBGeometry.round(p.x)), .number(WBGeometry.round(p.y))]) })
        }
        if kind == "image" { o["src"] = .string(src) }
        return .object(o)
    }

    var rect: CGRect { CGRect(x: x, y: y, width: w, height: h) }
    var isStroke: Bool { kind == "arrow" || kind == "pen" || kind == "line" }
    var hasText: Bool { !(kind == "pen" || kind == "line" || kind == "image") }
}

/// A comment thread, anchored to an item or to a point ("pt:x,y").
struct WBComment: Identifiable, Equatable {
    struct Message: Identifiable, Equatable {
        var id: String
        var author: String
        var name: String
        var text: String
    }
    var id: String
    var anchor: String
    var quote: String
    var resolved: Bool
    var messages: [Message]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        anchor = v["blockId"]?.string ?? ""
        quote = v["quote"]?.string ?? ""
        resolved = v["resolved"]?.bool ?? false
        var list: [Message] = []
        for m in v["messages"]?.array ?? [] {
            if let mid = m["id"]?.string {
                list.append(Message(id: mid, author: m["author"]?.string ?? "person", name: m["name"]?.string ?? "", text: m["text"]?.string ?? ""))
            }
        }
        messages = list
    }

    /// The point it is pinned at, when it is pinned to a point.
    var point: CGPoint? {
        guard anchor.hasPrefix("pt:") else { return nil }
        let parts = anchor.dropFirst(3).split(separator: ",")
        guard parts.count == 2, let px = Double(parts[0]), let py = Double(parts[1]) else { return nil }
        return CGPoint(x: px, y: py)
    }
}

enum WBPalette {
    static let names: [String] = ["yellow", "orange", "red", "pink", "purple", "blue", "teal", "green", "gray", "white", "black"]

    static func fill(_ name: String) -> Color {
        switch name {
        case "yellow": return Color(hex: 0xFFF1A8)
        case "orange": return Color(hex: 0xFFDCBF)
        case "red": return Color(hex: 0xFFCDC8)
        case "pink": return Color(hex: 0xFFD3E8)
        case "purple": return Color(hex: 0xE4D9FF)
        case "blue": return Color(hex: 0xD5E5FF)
        case "teal": return Color(hex: 0xCCEFEA)
        case "green": return Color(hex: 0xD6F2D3)
        case "gray": return Color(hex: 0xECEAE4)
        default: return Color(hex: 0xFFFFFF)
        }
    }

    static func line(_ name: String) -> Color {
        switch name {
        case "yellow": return Color(hex: 0xD4A800)
        case "orange": return Color(hex: 0xE07A2E)
        case "red": return Color(hex: 0xD64541)
        case "pink": return Color(hex: 0xC2417A)
        case "purple": return Color(hex: 0x7A5AF5)
        case "blue": return Color(hex: 0x3B6FD8)
        case "teal": return Color(hex: 0x1F9C8F)
        case "green": return Color(hex: 0x2F9E44)
        case "gray": return Color(hex: 0x7B7F87)
        case "white": return Color(hex: 0xC9C6BE)
        default: return Color(hex: 0x1F1F1F)
        }
    }

    static func text(_ name: String) -> Color {
        switch name {
        case "yellow": return Color(hex: 0x7A5C00)
        case "orange": return Color(hex: 0xA4501A)
        case "red": return Color(hex: 0xA12A26)
        case "pink": return Color(hex: 0x8F2A5A)
        case "purple": return Color(hex: 0x5638C4)
        case "blue": return Color(hex: 0x2A52A8)
        case "teal": return Color(hex: 0x16736A)
        case "green": return Color(hex: 0x22743A)
        case "gray": return Color(hex: 0x4A4D52)
        default: return Color(hex: 0x1F1F1F)
        }
    }

    /// The swatch shown in the colour menu.
    static func swatch(_ name: String) -> Color {
        (name == "black" || name == "white") ? line(name) : fill(name)
    }

    static func defaultColor(_ kind: String) -> String {
        switch kind {
        case "sticky": return "yellow"
        case "rect", "ellipse", "diamond": return "blue"
        case "frame", "image": return "gray"
        default: return "black"
        }
    }

    static func defaultSize(_ kind: String) -> CGSize {
        switch kind {
        case "sticky": return CGSize(width: 200, height: 200)
        case "rect": return CGSize(width: 220, height: 120)
        case "ellipse": return CGSize(width: 200, height: 130)
        case "diamond": return CGSize(width: 200, height: 140)
        case "text": return CGSize(width: 260, height: 48)
        case "frame": return CGSize(width: 640, height: 420)
        case "image": return CGSize(width: 320, height: 220)
        default: return CGSize(width: 100, height: 100)
        }
    }
}

enum WBGeometry {
    static func round(_ v: Double) -> Double { (v * 10).rounded() / 10 }
    static func round(_ v: CGFloat) -> Double { (Double(v) * 10).rounded() / 10 }

    /// Where a line from the centre of `item` towards `target` leaves its outline.
    static func edgePoint(_ item: WBItem, toward target: CGPoint) -> CGPoint {
        let hw = max(1, item.w / 2)
        let hh = max(1, item.h / 2)
        let cx = item.x + hw
        let cy = item.y + hh
        let dx = Double(target.x) - cx
        let dy = Double(target.y) - cy
        if dx == 0 && dy == 0 { return CGPoint(x: cx, y: cy) }
        var t: Double
        if item.kind == "ellipse" {
            t = 1 / ((dx / hw) * (dx / hw) + (dy / hh) * (dy / hh)).squareRoot()
        } else if item.kind == "diamond" {
            t = 1 / (abs(dx) / hw + abs(dy) / hh)
        } else {
            let tx: Double = dx != 0 ? hw / abs(dx) : Double.infinity
            let ty: Double = dy != 0 ? hh / abs(dy) : Double.infinity
            t = min(tx, ty)
        }
        t = min(1, t)
        return CGPoint(x: cx + dx * t, y: cy + dy * t)
    }

    static func centre(_ item: WBItem) -> CGPoint { CGPoint(x: item.x + item.w / 2, y: item.y + item.h / 2) }

    /// The two ends of an arrow, on the outline of the items it joins.
    static func ends(_ arrow: WBItem, _ byId: [String: WBItem]) -> (CGPoint, CGPoint) {
        var a: WBItem? = nil
        var b: WBItem? = nil
        var pa = CGPoint.zero
        var pb = CGPoint.zero
        if let f = arrow.from {
            switch f {
            case .item(let id): a = byId[id]; if let a { pa = centre(a) }
            case .point(let p): pa = p
            }
        }
        if let t = arrow.to {
            switch t {
            case .item(let id): b = byId[id]; if let b { pb = centre(b) }
            case .point(let p): pb = p
            }
        }
        let s: CGPoint = a.map { edgePoint($0, toward: pb) } ?? pa
        let e: CGPoint = b.map { edgePoint($0, toward: pa) } ?? pb
        return (s, e)
    }

    /// Distance from p to the segment a-b.
    static func distance(_ p: CGPoint, _ a: CGPoint, _ b: CGPoint) -> Double {
        let dx = Double(b.x - a.x)
        let dy = Double(b.y - a.y)
        let len = dx * dx + dy * dy
        var t = len > 0 ? (Double(p.x - a.x) * dx + Double(p.y - a.y) * dy) / len : 0
        t = max(0, min(1, t))
        let qx = Double(a.x) + t * dx
        let qy = Double(a.y) + t * dy
        let ex = Double(p.x) - qx
        let ey = Double(p.y) - qy
        return (ex * ex + ey * ey).squareRoot()
    }

    /// The box around items (arrows count by their ends), or nil.
    static func bounds(_ items: [WBItem], _ byId: [String: WBItem]) -> CGRect? {
        var box: CGRect? = nil
        for it in items {
            var r = it.rect
            if it.kind == "arrow" {
                let (s, e) = ends(it, byId)
                r = CGRect(x: min(s.x, e.x), y: min(s.y, e.y), width: abs(e.x - s.x), height: abs(e.y - s.y))
            }
            box = box.map { $0.union(r) } ?? r
        }
        return box
    }

    /// The arrowhead's two wings at the end of a-b.
    static func head(_ a: CGPoint, _ b: CGPoint, _ stroke: Double) -> (CGPoint, CGPoint) {
        let angle = atan2(Double(b.y - a.y), Double(b.x - a.x))
        let l = 10 + stroke * 2
        let p1 = CGPoint(x: Double(b.x) - l * cos(angle + 0.42), y: Double(b.y) - l * sin(angle + 0.42))
        let p2 = CGPoint(x: Double(b.x) - l * cos(angle - 0.42), y: Double(b.y) - l * sin(angle - 0.42))
        return (p1, p2)
    }

    /// Items in drawing order: frames first, then by z.
    static func sorted(_ items: [WBItem]) -> [WBItem] {
        items.sorted { a, b in
            let fa = a.kind == "frame" ? 0 : 1
            let fb = b.kind == "frame" ? 0 : 1
            if fa != fb { return fa < fb }
            return a.z < b.z
        }
    }

    static func newId() -> String {
        let hex = "0123456789abcdef"
        var out = "i"
        for _ in 0..<10 { out.append(hex.randomElement() ?? "0") }
        return out
    }
}
