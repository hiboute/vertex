#if DEBUG
import AppKit
import Foundation

/// Debug-only end-to-end check against the signed-in harness, with the app's
/// own session (it never reads or prints credentials). Writes a report to
/// `-VertexE2EOut` (a text file) and a light screenshot of each session.
///   -VertexE2E YES -VertexE2EOut /path/report.txt
///   [-VertexE2EFolder /path] [-VertexE2EPrompt "…"]   a This Mac session
///   [-VertexE2ERepo owner/name] [-VertexE2ERepoPrompt "…"]   a Cloud session (Default + repo)
/// Stops at once, writing "signed-out", if the harness asks for a sign-in.
enum MacE2E {
    static var d: UserDefaults { .standard }
    static var isOn: Bool { d.bool(forKey: "VertexE2E") }

    @MainActor static func run(connection: Connection) {
        guard isOn, let out = d.string(forKey: "VertexE2EOut") else { return }
        Task { @MainActor in
            let r = Report(path: out)
            r.line("start \(Date())")
            let store = connection.store
            // 1. Signed in?
            for _ in 0..<60 where store.auth.state != .signedIn {
                if case .signedOut(let e) = store.auth.state { r.line("signed-out \(e?.localizedDescription ?? "")"); return }
                try? await Task.sleep(for: .milliseconds(500))
            }
            guard store.auth.state == .signedIn else { r.line("auth-timeout \(store.auth.state)"); return }
            r.line("signed-in")
            if d.bool(forKey: "VertexE2EDump") {
                // The raw session list and the workspaces, for comparing with the web.
                try? await Task.sleep(for: .seconds(6))
                if let list = try? await store.rpc.call("session/list", ["_request": [:]]) {
                    let items = list["items"]?.array ?? []
                    r.line("session/list items=\(items.count) keys=\(list.object.map { Array($0.keys).sorted() } ?? [])")
                    for i in items { r.line("S \(compact(i))") }
                }
                for w in store.workspaces { r.line("W \(w.id) \(w.title) \(w.path) ids=\(w.sessionIds)") }
                r.line("done-dump")
                return
            }

            // 2. The runner's poll and the device list.
            // Up to 40 s: the first long-poll answer can take up to 25 s.
            for _ in 0..<80 where connection.runner.status != .connected { try? await Task.sleep(for: .milliseconds(500)) }
            r.line("runner \(connection.runner.status) deviceId=\(connection.runner.deviceId)")
            do {
                let v = try await store.rpc.http("GET", "api/runtime-tools/devices")
                for dev in v["devices"]?.array ?? [] {
                    r.line("device id=\(dev["id"]?.string ?? "?") name=\(dev["name"]?.string ?? "?") online=\(dev["online"].map { "\($0)" } ?? "?") lastSeen=\(dev["lastSeen"].map { "\($0)" } ?? "?")")
                }
                if (v["devices"]?.array ?? []).isEmpty { r.line("devices-raw \(compact(v))") }
            } catch { r.line("devices-error \(error.localizedDescription)") }

            // 3. A This Mac session.
            if let folder = d.string(forKey: "VertexE2EFolder") {
                let prompt = d.string(forKey: "VertexE2EPrompt") ?? "run pwd and ls"
                await session(r, store: store, label: "mac", out: out,
                              env: .thisMac(deviceId: connection.runner.deviceId, root: folder), repos: [], prompt: prompt)
                connection.runner.used(folder)
            }
            // 5. A Cloud session with Default and one repository.
            if let repo = d.string(forKey: "VertexE2ERepo") {
                let prompt = d.string(forKey: "VertexE2ERepoPrompt") ?? "run pwd and ls, then git log --oneline -1"
                await session(r, store: store, label: "cloud", out: out, env: nil, repos: [repo], prompt: prompt)
            }
            r.line("done \(Date())")
        }
    }

    @MainActor private static func session(_ r: Report, store: HarnessStore, label: String, out: String,
                                           env: HarnessEnvironment?, repos: [String], prompt: String) async {
        do {
            let sid = try await HarnessEnvironments.startSession(store, environment: env, repos: repos) { n in
                if let n { r.line("\(label) note \(n)") }
            }
            r.line("\(label) session \(sid)")
            store.open(sid)
            guard let c = store.current else { r.line("\(label) no-controller"); return }
            let sent = await c.send(prompt, attachments: [])
            r.line("\(label) sent \(sent)")
            try? await Task.sleep(for: .seconds(3))
            for _ in 0..<240 where c.isRunning { try? await Task.sleep(for: .seconds(1)) }
            r.line("\(label) finished running=\(c.isRunning)")
            let events = c.transcript.events.keys.sorted().compactMap { c.transcript.events[$0] }
            let dump = events.map(compact).joined(separator: "\n")
            try? dump.write(toFile: out + ".\(label).events.jsonl", atomically: true, encoding: .utf8)
            r.line("\(label) events \(events.count)")
            try? await Task.sleep(for: .seconds(1))
            if let w = NSApp.windows.first(where: { $0.isVisible && $0.frame.width > 500 && !$0.isSheet }) {
                MacSnapshot.save(w, to: out + ".\(label).png")
            }
        } catch {
            r.line("\(label) error \(error.localizedDescription)")
        }
    }

    private static func compact(_ v: JSONValue) -> String {
        (try? String(data: JSONEncoder().encode(v), encoding: .utf8)) ?? "\(v)"
    }

    final class Report {
        let path: String
        init(path: String) { self.path = path; try? "".write(toFile: path, atomically: true, encoding: .utf8) }
        func line(_ s: String) {
            let old = (try? String(contentsOfFile: path, encoding: .utf8)) ?? ""
            try? (old + s + "\n").write(toFile: path, atomically: true, encoding: .utf8)
        }
    }
}
#endif
