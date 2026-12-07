import Foundation
import UserNotifications

/// What deserves a local notification. Pure, so it can be tested.
struct NotificationPolicy {
    struct Note: Equatable {
        var id: String
        var title: String
        var body: String
        var sessionId: String
        var category: String     // approval | question | finished
    }

    /// Event ids already notified, so a replayed waterfall does not ring twice.
    var seen: [String] = []
    var maxSeen = 200

    mutating func pendingArrived(_ p: PendingRequest, title: String) -> Note? {
        guard !seen.contains(p.id) else { return nil }
        remember(p.id)
        switch p.kind {
        case .approval(let tool, _, _):
            return Note(id: p.id, title: "Approval needed", body: "\(title): \(tool) is waiting for you.",
                        sessionId: p.sessionId, category: "approval")
        case .questions(let qs):
            let q = qs.first?.question ?? "The agent has a question."
            return Note(id: p.id, title: title, body: q, sessionId: p.sessionId, category: "question")
        }
    }

    /// A turn finished when a session goes from running to idle.
    mutating func runningChanged(_ sessionId: String, was: Bool, now: Bool, title: String, at: Date = Date()) -> Note? {
        guard was, !now else { return nil }
        let id = "done-\(sessionId)-\(Int(at.timeIntervalSince1970))"
        guard !seen.contains(id) else { return nil }
        remember(id)
        return Note(id: id, title: title, body: "Finished.", sessionId: sessionId, category: "finished")
    }

    private mutating func remember(_ id: String) {
        seen.append(id)
        if seen.count > maxSeen { seen.removeFirst(seen.count - maxSeen) }
    }

    /// Badge: how many approvals and questions wait for an answer.
    static func badge(_ pending: [PendingRequest]) -> Int { pending.count }
}

/// Posts local notifications while the app is not in front, keeps the
/// badge equal to what is waiting, and routes taps back to a session.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    var policy = NotificationPolicy(seen: UserDefaults.standard.stringArray(forKey: "notifiedIds") ?? [])
    var isActive = true
    var onOpen: ((String) -> Void)?
    var enabled: Bool { UserDefaults.standard.object(forKey: "notifications") as? Bool ?? true }

    private var center: UNUserNotificationCenter { .current() }

    override init() {
        super.init()
        center.delegate = self
    }

    /// Ask once, after the first sign-in.
    func requestPermissionIfNeeded() async {
        guard !Demo.isOn, !UserDefaults.standard.bool(forKey: "askedNotifications") else { return }
        UserDefaults.standard.set(true, forKey: "askedNotifications")
        _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
    }

    func pendingArrived(_ p: PendingRequest, title: String) {
        guard let n = policy.pendingArrived(p, title: title) else { return }
        save()
        post(n)
    }

    func runningChanged(_ sid: String, was: Bool, now: Bool, title: String) {
        guard let n = policy.runningChanged(sid, was: was, now: now, title: title) else { return }
        save()
        post(n)
    }

    /// Answered elsewhere: drop its banner.
    func withdraw(_ eventId: String) {
        center.removeDeliveredNotifications(withIdentifiers: [eventId])
    }

    func setBadge(_ n: Int) {
        center.setBadgeCount(n) { _ in }
    }

    private func post(_ n: NotificationPolicy.Note) {
        guard !isActive, enabled else { return }
        let c = UNMutableNotificationContent()
        c.title = n.title
        c.body = n.body
        c.sound = n.category == "finished" ? nil : .default
        c.threadIdentifier = n.sessionId
        c.categoryIdentifier = n.category
        c.userInfo = ["sessionId": n.sessionId]
        c.interruptionLevel = n.category == "finished" ? .passive : .timeSensitive
        center.add(UNNotificationRequest(identifier: n.id, content: c, trigger: nil))
    }

    private func save() { UserDefaults.standard.set(policy.seen, forKey: "notifiedIds") }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard let sid = response.notification.request.content.userInfo["sessionId"] as? String else { return }
        await MainActor.run { onOpen?(sid) }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                            willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        // In front, the app already shows what needs the user.
        []
    }
}
