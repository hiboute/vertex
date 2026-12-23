import Foundation
#if DEBUG && canImport(UIKit)
import UIKit
#endif

/// The demo's stand-in for the Steel plugin's panel routes: with `-HarnessDemo YES
/// -HarnessDemoScreen browser` the browser panel shows the native Steel screen
/// against this (no server, no `-HarnessDemoSteel`), with a page, the lease, a
/// handoff, the inbox, procedures, receipts, activity, downloads, a check and a
/// recording. `-HarnessDemoSteelPage tools|inbox|procedures|run|receipts|activity|downloads|
/// browsers|comment|check|recording|connector` opens one of its pages (connector: no Steel connector).
enum SteelDemo {
    static let base = URL(string: "https://steel-demo.invalid")!

    #if DEBUG
    static var page: String? { Demo.isOn ? UserDefaults.standard.string(forKey: "HarnessDemoSteelPage") : nil }

    static func handles(_ url: URL?) -> Bool { url?.host == base.host }

    private final class Box: @unchecked Sendable {
        let lock = NSLock()
        var human = false
        var handoff = true
        var recorded = 0
        var parkedHere = false

        func with<T>(_ f: (Box) -> T) -> T { lock.lock(); defer { lock.unlock() }; return f(self) }
    }

    private static let box = Box()

    private static func ms(_ ago: TimeInterval) -> Double { (Date().timeIntervalSince1970 - ago) * 1000 }
    private static func iso(_ ago: TimeInterval) -> String { ISO8601DateFormatter().string(from: Date().addingTimeInterval(-ago)) }

    /// Demo answers are written as JSON text: one literal of mixed types each.
    private static func parse(_ text: String) -> Any? { try? JSONSerialization.jsonObject(with: Data(text.utf8)) }

    static func answer(_ r: URLRequest) throws -> Any? {
        let path = r.url?.lastPathComponent ?? ""
        let items = r.url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems } ?? []
        let query = Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
        let body = r.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        let action = body["action"] as? String ?? query["action"] ?? ""
        switch path {
        case "state": return parse(state(pick: query["steel"] ?? ""))
        case "control": return parse(control(action))
        case "session": return parse(session(action, post: r.httpMethod == "POST"))
        case "work": return parse(try work(action))
        case "inspect":
            return parse(##"{"element": {"tag": "button", "selector": "#place-order", "label": "Place order", "text": "Place order", "title": "Checkout · Example Shop", "url": "https://shop.example.com/checkout", "regionText": "Place order"}}"##)
        case "input":
            guard body["demonstrationId"] != nil else { return parse(#"{"ok": true}"#) }
            let n = box.with { b -> Int in b.recorded += 1; return b.recorded }
            return parse(#"{"ok": true, "demonstration": \#(demonstration(steps: min(3, n)))}"#)
        case "open": return parse(#"{"pageId": "page-1"}"#)
        case "connectors":
            // A healthy Steel connector, unless the connector banner is the page asked for.
            return page == "connector" ? parse(#"{"connectors": []}"#)
                : parse(#"{"connectors": [{"id": "c1", "name": "steel", "enabled": true, "status": {"state": "ready", "tools": [{"name": "browser_navigate"}]}}]}"#)
        default: throw SteelLiveClient.Failure(status: 404, message: "Unknown Steel panel route.")
        }
    }

    private static func state(pick: String) -> String {
        let parked = box.with { $0.parkedHere }
        let mine = pick.isEmpty || pick == "demo-steel"
        let pages = mine && !parked ? #"""
            [{"id": "page-1", "url": "https://shop.example.com/checkout", "title": "Checkout · Example Shop"},
             {"id": "page-2", "url": "https://docs.example.com/returns", "title": "Returns policy"}]
            """# : "[]"
        let id = mine ? "demo-steel" : pick
        let status = mine ? (parked ? "parked" : "live") : "parked"
        let saved = parked ? #", {"id": "demo-steel", "name": "This chat"}"# : ""
        return #"""
        {"enabled": true, "viewerUrl": "https://steel.example.com",
         "used": {"tool": "browser_click", "at": \#(ms(40)), "url": "https://shop.example.com/checkout"},
         "steel": {"id": "\#(id)", "status": "\#(status)", "pages": \#(pages),
                   "parked": [{"id": "demo-parked", "name": "Supplier portal"}\#(saved)],
                   "sessions": [{"id": "demo-steel", "name": "", "status": "\#(parked ? "parked" : "live")", "mine": true},
                                {"id": "demo-research", "name": "Research", "status": "live"}]}}
        """#
    }

    private static func control(_ action: String) -> String {
        let human: Bool = box.with { b in
            if action == "acquire" || action == "transfer" { b.human = true }
            if action == "release" { b.human = false }
            return b.human
        }
        let lease = human
            ? #"{"mode": "human", "ownerId": "you@example.com", "generation": 2, "expiresAt": "\#(iso(-60))"}"#
            : #"{"mode": "agent", "ownerId": "agent@example.com", "generation": 1, "expiresAt": "\#(iso(-45))"}"#
        return action == "acquire" || action == "transfer" ? #"{"token": "demo-token", "lease": \#(lease)}"# : #"{"lease": \#(lease)}"#
    }

    private static func session(_ action: String, post: Bool) -> String {
        if post {
            box.with { b in
                if action == "done" || action == "cancel" { b.handoff = false }
                if action == "park" { b.parkedHere = true }
                if action == "resume" { b.parkedHere = false }
            }
            return #"{"ok": true}"#
        }
        let waiting = box.with { $0.handoff }
        switch action {
        case "explanation":
            return waiting
                ? #"{"primary": {"title": "Waiting for you", "detail": "The agent asked for a sign-in at \#(iso(90)).", "next": "It parks the browser at \#(iso(-900)) if nobody answers."}, "lastAction": {"tool": "browser_request_human"}}"#
                : #"{"primary": {"title": "Working", "detail": "The agent is filling in the checkout form."}, "lastAction": {"tool": "browser_type"}}"#
        case "handoff":
            return waiting
                ? #"{"status": "waiting", "reason": "Sign in to the supplier portal", "instructions": "Type the one-time code sent to your phone, then press Done, continue."}"#
                : #"{"status": "none"}"#
        case "timeline":
            return #"""
            {"entries": [
              {"seq": 1, "tool": "browser_navigate", "at": "\#(iso(600))", "url": "https://shop.example.com", "screenshot": true},
              {"seq": 2, "tool": "browser_click", "at": "\#(iso(420))", "title": "Add to cart"},
              {"seq": 3, "tool": "browser_type", "at": "\#(iso(300))", "title": "Checkout · Example Shop", "screenshot": true},
              {"seq": 4, "kind": "handoff", "at": "\#(iso(90))", "status": "Waiting for a person"}]}
            """#
        case "files":
            return #"{"data": [{"path": "invoices/2026-12.pdf", "size": 48213}, {"path": "export.csv", "size": 1900}]}"#
        default:
            return #"{"error": "Unknown session action."}"#
        }
    }

    private static func work(_ action: String) throws -> String {
        switch action {
        case "inbox":
            return #"""
            {"items": [
              {"id": "rev-1", "kind": "review", "title": "Approve placing the order", "status": "waiting",
               "description": "The agent wants to press Place order for 2 items (84,90 €).", "revision": "r1",
               "actions": ["approve", "reject", "open"], "sessionId": "demo-steel",
               "details": {"contentHash": "h1", "proposal": {"action": "click", "selector": "#place-order", "total": "84,90 €"}}},
              {"id": "unc-1", "kind": "step", "title": "Did the payment go through?", "status": "uncertain",
               "description": "The page closed while the agent paid the invoice.", "revision": "r4",
               "actions": ["retry", "answer"], "sessionId": "demo-steel", "details": {"stepId": "pay"}},
              {"id": "q-1", "kind": "question", "title": "Which delivery address?", "status": "waiting",
               "description": "Two addresses are saved on the account.", "revision": "r2", "actions": ["answer", "open"],
               "sessionId": "demo-research"}],
             "unavailable": ["handoffs"]}
            """#
        case "procedures":
            return #"""
            {"procedures": [
              {"id": "reorder", "name": "Reorder supplies", "version": 3, "description": "Opens the shop, fills the cart and stops before paying.",
               "inputSchema": {"type": "object", "required": ["orderId"], "properties": {
                 "orderId": {"type": "string", "title": "Order to repeat", "description": "As on the invoice."},
                 "quantity": {"type": "integer", "title": "Quantity", "default": 1},
                 "express": {"type": "boolean", "title": "Express delivery", "default": false},
                 "country": {"type": "string", "title": "Country", "enum": ["FR", "DE", "BE"], "default": "FR"}}}},
              {"id": "check-confirm", "name": "Order confirmation shows", "version": 1,
               "description": "Browser acceptance check created from a selected page region.", "inputSchema": {"type": "object", "properties": {}}}]}
            """#
        case "receipts":
            return #"""
            {"receipts": [
              {"id": "rc-1", "status": "verified", "summary": "Reorder supplies finished: the cart holds 2 items.", "sessionId": "demo-steel",
               "assertions": [{"id": "a1", "label": "Cart shows 2 items", "status": "passed"}]},
              {"id": "rc-2", "status": "uncertain", "summary": "Invoice payment: the page closed before the confirmation.",
               "assertions": [{"id": "a2", "label": "Payment confirmed", "status": "unavailable", "reason": "The page was gone."}]}]}
            """#
        case "assertion-check":
            return #"""
            {"result": {"status": "passed", "actual": "Place order", "url": "https://shop.example.com/checkout", "observedAt": "\#(iso(0))"},
             "evidence": {"type": "screenshot", "mimeType": "image/jpeg", "data": "\#(frame()?.base64EncodedString() ?? "")", "sha256": "9f2c41e1"}}
            """#
        case "assertion-save", "demonstration-save": return #"{"id": "saved", "version": 1}"#
        case "demonstration-start":
            box.with { $0.recorded = 0 }
            return #"{"demonstration": \#(demonstration(steps: 0))}"#
        case "demonstration-read": return #"{"demonstration": \#(demonstration(steps: 3))}"#
        case "demonstration-discard": return #"{"discarded": true}"#
        case "procedure-run", "inbox-action": return #"{"ok": true}"#
        default: throw SteelLiveClient.Failure(status: 400, message: "Unknown work action.")
        }
    }

    private static func demonstration(steps n: Int) -> String {
        let all = [
            #"{"id": "step_1", "kind": "commands", "input": {"commands": [{"command": "navigate", "url": "https://shop.example.com/checkout"}]}}"#,
            ##"{"id": "step_2", "kind": "commands", "input": {"commands": [{"command": "click", "target": {"css": "#email"}}]}, "review": {"summary": "Repeat a recorded click"}}"##,
            ##"{"id": "step_3", "kind": "commands", "input": {"commands": [{"command": "fill", "target": {"css": "#email"}, "value": {"$input": "input_1"}}]}}"##,
        ]
        let schema = n >= 3
            ? #"{"type": "object", "required": ["input_1"], "properties": {"input_1": {"type": "string", "title": "Text for the email field", "description": "Enter at run time; recorded keystrokes were not retained."}}}"#
            : #"{"type": "object", "required": [], "properties": {}}"#
        return #"{"id": "demo-recording", "revision": \#(n + 1), "url": "https://shop.example.com/checkout", "steps": [\#(all.prefix(n).joined(separator: ", "))], "inputSchema": \#(schema), "omissions": []}"#
    }

    static func asset(seq: Int?, path: String?) -> Data {
        if seq != nil { return frame() ?? Data() }
        return Data("Demo download \(path ?? "")\n".utf8)
    }

    static func stream(page: String) -> AsyncThrowingStream<SteelLiveClient.StreamEvent, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                while !Task.isCancelled {
                    let title = page == "page-2" ? "Returns policy" : "Checkout · Example Shop"
                    let url = page == "page-2" ? "https://docs.example.com/returns" : "https://shop.example.com/checkout"
                    let json = #"{"data": "\#(frame(title: title)?.base64EncodedString() ?? "")", "url": "\#(url)", "title": "\#(title)"}"#
                    if let f = SteelLive.Frame(json: json) { continuation.yield(.frame(f)) }
                    try? await Task.sleep(for: .seconds(2))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    /// A drawn checkout page, as JPEG (none on the Mac, which has no native Steel screen).
    static func frame(title: String = "Checkout · Example Shop") -> Data? {
        #if canImport(UIKit)
        let size = CGSize(width: 1280, height: 800)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            UIColor.white.setFill(); ctx.fill(CGRect(origin: .zero, size: size))
            UIColor(white: 0.95, alpha: 1).setFill(); ctx.fill(CGRect(x: 0, y: 0, width: size.width, height: 88))
            let big: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: 40), .foregroundColor: UIColor.black]
            let small: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 26), .foregroundColor: UIColor.darkGray]
            NSString(string: "Example Shop").draw(at: CGPoint(x: 48, y: 22), withAttributes: big)
            NSString(string: title).draw(at: CGPoint(x: 48, y: 130), withAttributes: big)
            for (i, label) in ["Email", "Delivery address", "Card number"].enumerated() {
                let y = 220 + CGFloat(i) * 120
                NSString(string: label).draw(at: CGPoint(x: 48, y: y), withAttributes: small)
                UIColor(white: 0.85, alpha: 1).setStroke()
                UIBezierPath(roundedRect: CGRect(x: 48, y: y + 40, width: 640, height: 56), cornerRadius: 10).stroke()
            }
            UIColor(red: 0.25, green: 0.46, blue: 0.9, alpha: 1).setFill()
            UIBezierPath(roundedRect: CGRect(x: 48, y: 600, width: 260, height: 72), cornerRadius: 14).fill()
            NSString(string: "Place order").draw(at: CGPoint(x: 96, y: 618),
                                                 withAttributes: [.font: UIFont.boldSystemFont(ofSize: 30), .foregroundColor: UIColor.white])
        }
        return image.jpegData(compressionQuality: 0.7)
        #else
        return nil
        #endif
    }
    #endif
}
