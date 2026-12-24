import Foundation

#if DEBUG
/// The workbench's demo data: what the demo chat and the Today screen show of
/// bookmarks, templates, captures, sub-agents, links, notifications and search.
extension Demo {
    private static func ago(_ minutes: Double) -> JSONValue {
        .string(ISO8601DateFormatter().string(from: Date().addingTimeInterval(-minutes * 60)))
    }

    static var workbenchBookmarks: [JSONValue] {
        [["sessionId": .string(chatId), "messageId": "demo-answer-1", "title": "Fix Safari export button",
          "text": "The click handler ran before the file was ready, so Safari dropped the download. It now waits for the blob.",
          "note": "The fix to reuse for the PDF export", "at": ago(90)],
         ["sessionId": "s2", "messageId": "demo-answer-2", "title": "Plan the GPU-2 upgrade",
          "text": "Drain the queue at 22:00, stop the TTS model, update the driver, then run the smoke test.", "note": "", "at": ago(1500)]]
    }

    static var workbenchTemplates: [JSONValue] {
        [["id": "t1", "name": "Review a pull request", "prompt": "Review pull request {{number}} of {{repo|acme/vertex}}: correctness first, then tests.",
          "blanks": [["name": "number", "default": nil], ["name": "repo", "default": "acme/vertex"]], "left": []],
         ["id": "t2", "name": "Write release notes", "prompt": "Write the release notes of the last week, in plain words.", "blanks": [], "left": []]]
    }

    static var workbenchCaptures: [JSONValue] {
        [["id": "c1", "title": "Check the backup of the NAS", "status": "queued", "createdAt": ago(40), "sessionId": "s2"],
         ["id": "c2", "title": "Photo of the rack labels", "status": "failed", "createdAt": ago(300), "sessionId": "s1",
          "error": "The selected project is no longer available."]]
    }

    static var workbenchChildren: [Workbench.Child] {
        [Workbench.Child(id: "demo-sub-1", title: "Search the Safari bug tracker", depth: 1, running: true),
         Workbench.Child(id: "demo-sub-2", title: "Write the regression test", depth: 1, running: false)]
    }

    static var workbenchLinks: [Workbench.SessionLink] {
        [Workbench.SessionLink(id: "m1", panel: .missions, label: "Mission", text: "Ship the export fix", note: "running"),
         Workbench.SessionLink(id: "k", panel: .knowledge, label: "Knowledge", text: "3 notes given to the last turn")]
    }

    /// The Today screen with its captures and templates.
    static var todayWorkbench: JSONValue {
        var o = today.object ?? [:]
        o["captures"] = .array(workbenchCaptures)
        o["templates"] = .array(workbenchTemplates)
        return .object(o)
    }

    static var todayReminders: JSONValue {
        ["due": [["id": "r1", "sessionId": "s1", "title": "Approve a push to infra", "dueAt": ago(10), "note": "Before the deploy window"]],
         "upcoming": [["id": "r2", "sessionId": "s2", "title": "Fix Safari export button", "dueAt": ago(-600), "repeat": "weekdays"]]]
    }

    static var workbenchNotify: JSONValue {
        ["kinds": [["id": "approval", "label": "A chat asks for an approval"], ["id": "question", "label": "A chat asks you a question"],
                   ["id": "answer", "label": "A chat finished its answer"], ["id": "reminder", "label": "A reminder you set on a chat is due"],
                   ["id": "weekly", "label": "Your week in short, on Monday morning"]],
         "events": ["approval": true, "question": true, "answer": false, "reminder": true, "weekly": true],
         "quiet": ["enabled": true, "start": "22:00", "end": "07:30", "timeZone": "Europe/Paris"],
         "held": 2,
         "webhook": ["address": "https://hooks.example.com/…a1b2", "paused": false, "failures": 1, "maxFailures": 10,
                     "lastAt": ago(25), "lastStatus": 200, "lastError": nil]]
    }

    static var workbenchSearch: JSONValue {
        ["results": [["sessionId": "s2", "title": "Fix Safari export button", "where": "message", "role": "assistant", "date": ago(90),
                      "parts": [["text": "…the click handler ran before the ", "hit": false], ["text": "export", "hit": true], ["text": " file was ready…", "hit": false]]],
                     ["sessionId": "s1", "title": "Export the audit log", "where": "title", "date": ago(2000), "parts": []]],
         "truncated": false]
    }
}
#endif
