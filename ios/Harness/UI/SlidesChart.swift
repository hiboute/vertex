import SwiftUI

// A deck's charts at slide scale, as the web draws them (artifacts/kinds/slides-chart.js): a chart
// (the JSON of a Docs chart: kind bar | line | area | pie, title, labels, series, unit) is laid out
// once as drawing parts in its element's box, with type sizes a room can read and colours from the
// slide (the accent first, then hues that stay apart from it). The editor, the thumbnails, Present
// and the presenter view draw the same parts, so a chart looks as it does on the web and in the
// PowerPoint and PDF downloads.

/// A Docs chart, cleaned as docs.js cleanChart does.
struct SlideChartData: Equatable {
    struct Series: Equatable {
        var name: String
        var values: [Double]
    }
    var kind: String
    var title: String
    var labels: [String]
    var series: [Series]
    var unit: String

    init(_ v: JSONValue?) {
        let k = v?["kind"]?.string ?? v?["type"]?.string ?? "bar"
        kind = ["bar", "line", "pie", "area"].contains(k) ? k : "bar"
        title = String(Self.text(v?["title"]).prefix(160))
        labels = (v?["labels"]?.array ?? []).prefix(200).map { String(Self.text($0).prefix(80)) }
        let count = labels.count
        var all: [Series] = []
        for (k, s) in (v?["series"]?.array ?? []).prefix(8).enumerated() {
            let raw = s["values"]?.array ?? []
            let values = (0..<count).map { i -> Double in
                guard i < raw.count, let n = raw[i].double, n.isFinite else { return 0 }
                return n
            }
            let name = Self.text(s["name"])
            all.append(Series(name: String((name.isEmpty ? "Series \(k + 1)" : name).prefix(80)), values: values))
        }
        series = all.isEmpty ? [Series(name: "Series 1", values: Array(repeating: 0, count: count))] : all
        unit = String(Self.text(v?["unit"]).prefix(12))
    }

    private static func text(_ v: JSONValue?) -> String {
        if let s = v?.string { return s.trimmingCharacters(in: .whitespacesAndNewlines) }
        if let n = v?.double { return n == n.rounded() && abs(n) < 1e15 ? String(Int(n)) : String(n) }
        return ""
    }
}

/// One drawing part, in the chart box's units (slides-chart.js parts).
enum SlideChartPart: Equatable {
    case rect(x: Double, y: Double, w: Double, h: Double, fill: String, opacity: Double)
    case line(x1: Double, y1: Double, x2: Double, y2: Double, stroke: String, width: Double, opacity: Double)
    case path(points: [CGPoint], stroke: String?, width: Double, fill: String?, opacity: Double, closed: Bool)
    case circle(cx: Double, cy: Double, r: Double, fill: String)
    /// Angles in radians, clockwise from the x axis.
    case wedge(cx: Double, cy: Double, r: Double, a0: Double, a1: Double, fill: String)
    /// y is the baseline; anchor is start, middle or end.
    case text(x: Double, y: Double, s: String, size: Double, fill: String, anchor: String, bold: Bool, opacity: Double)
}

enum SlideChartLayout {
    static let base = ["#2a62d1", "#e07a2e", "#2f9e6e", "#c2417a", "#7a5af5", "#c9a227", "#3aa6b9", "#8a8f98"]

    /// About how wide a text is at a size (a sans face, mixed case).
    static func textWidth(_ s: String, _ size: Double, bold: Bool = false) -> Double {
        Double(s.count) * size * (bold ? 0.58 : 0.54)
    }

    private static func far(_ a: String, _ b: String) -> Double {
        let x = SlideColor.rgb(a), y = SlideColor.rgb(b)
        return ((x[0] - y[0]) * (x[0] - y[0]) + (x[1] - y[1]) * (x[1] - y[1]) + (x[2] - y[2]) * (x[2] - y[2])).squareRoot()
    }

    /// n series colours: the accent first, then hues far enough from it.
    static func seriesColors(_ accent: String, _ n: Int) -> [String] {
        var out = [accent]
        for c in base where out.count < n && out.allSatisfy({ far($0, c) > 90 }) { out.append(c) }
        var i = 0
        while out.count < n { out.append(base[i % base.count]); i += 1 }
        return Array(out.prefix(max(1, n)))
    }

    private static func short(_ x: Double, _ digits: Int) -> String {
        var s = String(format: "%.\(digits)f", x)
        if s.contains(".") {
            while s.hasSuffix("0") { s.removeLast() }
            if s.hasSuffix(".") { s.removeLast() }
        }
        return s
    }

    /// A number as a chart shows it: 1.2k, 3.4M; a currency unit before it, another unit after it.
    static func formatValue(_ v: Double, unit: String = "") -> String {
        let a = abs(v)
        let s: String
        if a >= 1e9 { s = short(v / 1e9, a >= 1e10 ? 0 : 1) + "B" }
        else if a >= 1e6 { s = short(v / 1e6, a >= 1e7 ? 0 : 1) + "M" }
        else if a >= 1e4 { s = short(v / 1e3, a >= 1e5 ? 0 : 1) + "k" }
        else if v == v.rounded() { s = String(Int(v)) }
        else { s = short(v, a < 10 ? 2 : 1) }
        if unit.isEmpty { return s }
        if ["$", "\u{20ac}", "\u{a3}", "\u{a5}"].contains(unit) { return v < 0 ? "-" + unit + String(s.dropFirst()) : unit + s }
        return s + unit
    }

    static func niceStep(_ raw: Double) -> Double {
        let r = raw == 0 ? 1 : raw
        let p = pow(10, floor(log10(r)))
        let f = raw / p
        return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p
    }

    private static func clip(_ s: String, _ chars: Int) -> String {
        s.count > chars ? String(s.prefix(max(1, chars - 1))) + "\u{2026}" : s
    }

    /// A chart laid out in a w x h box (slide units) in a slide's look, as parts in paint order.
    static func parts(_ c: SlideChartData, w: Double, h: Double, look: SlideLook) -> [SlideChartPart] {
        let fg = look.fg, bg = look.bg
        var parts: [SlideChartPart] = []
        let T = max(22, min(34, (h / 15).rounded()))
        let S = max(18, min(26, (min(h / 22, w / 34)).rounded()))
        var top = 0.0
        if !c.title.isEmpty {
            parts.append(.text(x: 0, y: T, s: clip(c.title, Int(floor(w / (T * 0.58)))), size: T, fill: fg, anchor: "start", bold: true, opacity: 1))
            top = (T * 1.6).rounded()
        }
        if c.kind == "pie" {
            let labels = Array(c.labels.prefix(8))
            let values = (c.series.first?.values ?? []).prefix(8).map { max(0, $0) }
            let sum = values.reduce(0, +)
            let total = sum == 0 ? 1 : sum
            let colors = seriesColors(look.accent, labels.count)
            let rows = labels.enumerated().map { i, l in
                (l: clip(l, 22), p: String(Int(((i < values.count ? values[i] : 0) / total * 100).rounded())) + "%")
            }
            let legendW = min(w * 0.5, max(0, rows.map { textWidth($0.l + "  " + $0.p, S) }.max() ?? 0) + S * 1.6)
            let r = max(8, min((w - legendW - S * 2) / 2, (h - top - 4) / 2))
            let cx = r, cy = top + (h - top) / 2
            var a = -Double.pi / 2
            for (i, v) in values.enumerated() {
                let a1 = a + v / total * Double.pi * 2
                if v > 0, i < colors.count { parts.append(.wedge(cx: cx, cy: cy, r: r, a0: a, a1: a1, fill: colors[i])) }
                a = a1
            }
            parts.append(.circle(cx: cx, cy: cy, r: r * 0.56, fill: bg))
            let lineH = S * 1.75
            let y0 = cy - Double(rows.count) * lineH / 2 + S * 0.8
            let lx = cx + r + S * 1.6
            for (i, row) in rows.enumerated() {
                let y = y0 + Double(i) * lineH
                parts.append(.rect(x: lx, y: y - S * 0.78, w: S * 0.85, h: S * 0.85, fill: colors[min(i, colors.count - 1)], opacity: 1))
                parts.append(.text(x: lx + S * 1.3, y: y, s: row.l, size: S, fill: fg, anchor: "start", bold: false, opacity: 1))
                parts.append(.text(x: lx + S * 1.3 + textWidth(row.l + "  ", S), y: y, s: row.p, size: S, fill: fg, anchor: "start", bold: false, opacity: 0.6))
            }
            return parts
        }
        let series = c.series
        let colors = seriesColors(look.accent, series.count)
        if series.count > 1 {
            var x = 0.0
            let y = top + S
            for (i, s) in series.enumerated() {
                let name = clip(s.name, 24)
                parts.append(.rect(x: x, y: y - S * 0.78, w: S * 0.85, h: S * 0.85, fill: colors[i], opacity: 1))
                parts.append(.text(x: x + S * 1.25, y: y, s: name, size: S, fill: fg, anchor: "start", bold: false, opacity: 0.85))
                x += S * 1.25 + textWidth(name, S) + S * 1.4
            }
            top += (S * 2).rounded()
        }
        let all = series.flatMap { $0.values }
        let maxV = max(0, all.max() ?? 0), minV = min(0, all.min() ?? 0)
        let spread = (maxV - minV) / 4
        let step = niceStep(spread == 0 ? 1 : spread)
        let lo = floor(minV / step) * step, hi = max(lo + step, ceil(maxV / step) * step)
        var ticks: [Double] = []
        var v = lo
        while v <= hi + step / 1000 && ticks.count < 100 {
            ticks.append((v * 1e6).rounded() / 1e6)
            v += step
        }
        let labelW = (ticks.map { textWidth(formatValue($0, unit: c.unit), S) }.max() ?? 0) + S * 0.6
        let n = max(1, c.labels.count)
        let values1 = series.count == 1 && c.kind == "bar" && n <= 12
        let left = labelW.rounded(), right = w - 4, bottom = (h - S * 1.8).rounded(), plotTop = top + (values1 ? S * 1.4 : S * 0.6)
        func y(_ v: Double) -> Double { bottom - (v - lo) / (hi - lo) * (bottom - plotTop) }
        for t in ticks {
            parts.append(.line(x1: left, y1: y(t), x2: right, y2: y(t), stroke: fg, width: 1.5, opacity: 0.13))
            parts.append(.text(x: left - S * 0.45, y: y(t) + S * 0.35, s: formatValue(t, unit: c.unit), size: S, fill: fg, anchor: "end", bold: false, opacity: 0.62))
        }
        let slot = (right - left) / Double(n)
        let longest = Double(min(14, max(1, c.labels.map { $0.count }.max() ?? 1)))
        let every = slot > 0 ? max(1, Int(min(1000, ceil((longest * S * 0.54 + S * 0.6) / slot)))) : 1
        for (i, l) in c.labels.enumerated() where i % every == 0 {
            parts.append(.text(x: left + slot * (Double(i) + 0.5), y: bottom + S * 1.3, s: clip(l, max(3, Int(floor(slot * Double(every) / (S * 0.54))))),
                               size: S, fill: fg, anchor: "middle", bold: false, opacity: 0.75))
        }
        if c.kind == "bar" {
            let group = slot * (series.count > 1 ? 0.78 : 0.62)
            let bw = group / Double(series.count)
            for (j, s) in series.enumerated() {
                for (i, v) in s.values.enumerated() {
                    let x = left + slot * Double(i) + (slot - group) / 2 + Double(j) * bw + bw * 0.06
                    let y1 = y(max(v, 0)), y2 = y(min(v, 0))
                    parts.append(.rect(x: x, y: y1, w: bw * 0.88, h: max(1, y2 - y1), fill: colors[j], opacity: 1))
                    if values1 {
                        parts.append(.text(x: x + bw * 0.44, y: v >= 0 ? y1 - S * 0.4 : y2 + S * 1.1, s: formatValue(v, unit: c.unit), size: S, fill: fg, anchor: "middle", bold: true, opacity: 1))
                    }
                }
            }
        } else {
            for (j, s) in series.enumerated() {
                let points = s.values.enumerated().map { i, v in CGPoint(x: left + slot * (Double(i) + 0.5), y: y(v)) }
                if c.kind == "area", let first = points.first, let last = points.last {
                    let floorY = y(max(lo, 0))
                    parts.append(.path(points: points + [CGPoint(x: last.x, y: floorY), CGPoint(x: first.x, y: floorY)], stroke: nil, width: 0, fill: colors[j], opacity: 0.16, closed: true))
                }
                parts.append(.path(points: points, stroke: colors[j], width: max(3, (S * 0.2).rounded()), fill: nil, opacity: 1, closed: false))
                if n <= 24 {
                    for p in points { parts.append(.circle(cx: Double(p.x), cy: Double(p.y), r: max(4, S * 0.26), fill: colors[j])) }
                }
            }
        }
        if lo < 0 { parts.append(.line(x1: left, y1: y(0), x2: right, y2: y(0), stroke: fg, width: 2, opacity: 0.45)) }
        return parts
    }
}

/// A chart element drawn at a scale from its parts (the element's box is w x h slide units).
struct SlidesChart: View {
    var chart: JSONValue?
    var w: Double
    var h: Double
    var look: SlideLook
    var scale: CGFloat

    var body: some View {
        let parts = SlideChartLayout.parts(SlideChartData(chart), w: w, h: h, look: look)
        Canvas { ctx, _ in
            var c = ctx
            c.scaleBy(x: scale, y: scale)
            for p in parts { draw(p, in: c) }
        }
        .accessibilityLabel(SlideChartData(chart).title.isEmpty ? "Chart" : SlideChartData(chart).title)
    }

    private func draw(_ part: SlideChartPart, in ctx: GraphicsContext) {
        var c = ctx
        switch part {
        case let .rect(x, y, w, h, fill, opacity):
            c.opacity = opacity
            c.fill(Path(CGRect(x: x, y: y, width: w, height: h)), with: .color(look.color(fill)))
        case let .line(x1, y1, x2, y2, stroke, width, opacity):
            c.opacity = opacity
            var p = Path()
            p.move(to: CGPoint(x: x1, y: y1))
            p.addLine(to: CGPoint(x: x2, y: y2))
            c.stroke(p, with: .color(look.color(stroke)), lineWidth: width)
        case let .path(points, stroke, width, fill, opacity, closed):
            guard let first = points.first else { return }
            c.opacity = opacity
            var p = Path()
            p.move(to: first)
            for pt in points.dropFirst() { p.addLine(to: pt) }
            if closed { p.closeSubpath() }
            if let fill { c.fill(p, with: .color(look.color(fill))) }
            if let stroke { c.stroke(p, with: .color(look.color(stroke)), style: StrokeStyle(lineWidth: width, lineCap: .round, lineJoin: .round)) }
        case let .circle(cx, cy, r, fill):
            c.fill(Path(ellipseIn: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2)), with: .color(look.color(fill)))
        case let .wedge(cx, cy, r, a0, a1, fill):
            let center = CGPoint(x: cx, y: cy)
            var p = Path()
            if a1 - a0 >= Double.pi * 2 - 1e-6 {
                p.addEllipse(in: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2))
            } else {
                p.move(to: center)
                p.addArc(center: center, radius: r, startAngle: .radians(a0), endAngle: .radians(a1), clockwise: false)
                p.closeSubpath()
            }
            c.fill(p, with: .color(look.color(fill)))
        case let .text(x, y, s, size, fill, anchor, bold, opacity):
            c.opacity = opacity
            let text = Text(s).font(look.font(size: size, bold: bold, italic: false, heading: false)).foregroundColor(look.color(fill))
            let ax: CGFloat = anchor == "middle" ? 0.5 : anchor == "end" ? 1 : 0
            // The parts give the baseline; the text is placed by its bottom, a descender below it.
            c.draw(text, at: CGPoint(x: x, y: y + size * 0.24), anchor: UnitPoint(x: ax, y: 1))
        }
    }
}
