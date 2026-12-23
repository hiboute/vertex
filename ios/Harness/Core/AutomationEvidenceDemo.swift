import Foundation

#if DEBUG
/// The Automation tasks demo's acceptance checks, evidence and capability profiles.
extension Demo {
    static var demoChecks: JSONValue {
        [
            ["id": "c-digest", "kind": "file_exists", "label": "Digest written", "path": "reports/ci-digest.md"],
            ["id": "c-clean", "kind": "git_clean", "label": "Worktree left clean"],
            ["id": "c-health", "kind": "http_status", "label": "Status page answers", "url": "https://status.example/health", "status": 200],
        ]
    }

    /// The evidence of a verified run: what each check found.
    static func demoReceipt(_ nowMs: Double) -> JSONValue {
        let at = JSONValue.number(nowMs - 86_000_000)
        return [
            "status": "verified", "checkedAt": at, "cwd": "/home/agent/vertex-ios",
            "checks": [
                ["id": "c-digest", "label": "Digest written", "kind": "file_exists", "status": "passed",
                 "evidence": ["path": "reports/ci-digest.md", "bytes": 2184, "sha256": "9f2c4e7a1b0d3c5e8f6a2b4d7c9e1f3a5b7d9c2e4f6a8b0c1d3e5f7a9b2c4d6e"]],
                ["id": "c-clean", "label": "Worktree left clean", "kind": "git_clean", "status": "passed", "evidence": ["clean": true, "changedPaths": 0]],
                ["id": "c-health", "label": "Status page answers", "kind": "http_status", "status": "passed",
                 "evidence": ["url": "https://status.example/health", "status": 200]],
            ],
        ]
    }

    static var demoCapabilityProfiles: JSONValue {
        [
            ["id": "cp-readonly", "name": "Read the repository only", "mode": "limited"],
            ["id": "cp-full", "name": "Everything", "mode": "unrestricted"],
        ]
    }
}
#endif
