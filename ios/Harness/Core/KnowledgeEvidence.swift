import Foundation

/// One artifact of a project's evidence library (project-memory store: a private, immutable
/// copy of a file, kept in versions, each with its SHA-256). Captured from the project's folder,
/// uploaded as a project file (`kind: "knowledge"`), or imported from a task package.
struct KnowledgeArtifact: Identifiable, Equatable {
    struct Version: Identifiable, Equatable {
        var id: String
        var number: Int
        var filename: String
        var size: Int
        var sha256: String
        var mime: String
        var createdAt: Date?
        /// False for a version imported without its file data: metadata only, nothing to download.
        var available: Bool
    }

    var id: String
    var title: String
    var description: String
    /// report, screenshot, download, patch, evidence, file; "knowledge" for an uploaded project file.
    var kind: String
    var sourceType: String
    var sourceValue: String
    var sessionId: String?
    var taskId: String?
    var revision: Int
    var updatedAt: Date?
    /// The versions, newest last.
    var versions: [Version]
    /// The project a package it came from was exported from, "" when it was not imported.
    var importedFrom: String

    static let kinds = ["report", "screenshot", "download", "patch", "evidence", "file"]

    init?(_ v: JSONValue) {
        guard let id = v["id"]?.string else { return nil }
        self.id = id
        title = v["title"]?.string ?? "Untitled"
        description = v["description"]?.string ?? ""
        kind = v["kind"]?.string ?? "file"
        sourceType = v["source"]?["type"]?.string ?? "file"
        sourceValue = v["source"]?["value"]?.string ?? ""
        sessionId = v["sessionId"]?.string ?? v["source"]?["sessionId"]?.string
        taskId = v["taskId"]?.string
        revision = v["revision"]?.int ?? 0
        updatedAt = Dates.parse(v["updatedAt"]) ?? Dates.parse(v["createdAt"])
        importedFrom = v["importedFrom"]?["project"]?.string ?? ""
        versions = (v["versions"]?.array ?? []).enumerated().compactMap { i, x in
            guard let vid = x["id"]?.string else { return nil }
            return Version(id: vid, number: x["number"]?.int ?? i + 1, filename: x["filename"]?.string ?? "file",
                           size: x["size"]?.int ?? 0, sha256: x["sha256"]?.string ?? "", mime: x["mime"]?.string ?? "",
                           createdAt: Dates.parse(x["createdAt"]), available: x["available"]?.bool != false)
        }
    }

    var latest: Version? { versions.last }

    /// "Report · 2 versions · 12 KiB".
    var meta: String {
        var parts = [kind == "knowledge" ? "Project file" : kind.capitalized]
        parts.append(versions.count == 1 ? "1 version" : "\(versions.count) versions")
        if let l = latest { parts.append(KnowledgeEvidence.size(l.size)) }
        return parts.joined(separator: " \u{00B7} ")
    }
}

/// The evidence library, the portable task package and the Markdown file of project-memory
/// (`/api/project-memory/act`, `/export`, `/download`, `/markdown`).
enum KnowledgeEvidence {
    /// A check this app makes itself, in words for the person.
    struct Problem: LocalizedError { var errorDescription: String? }

    /// The largest package the server writes or reads (MAX_PACKAGE).
    static let maxPackageBytes = 12 * 1024 * 1024

    static func size(_ bytes: Int) -> String {
        bytes < 1024 ? "\(bytes) B" : "\(Int((Double(bytes) / 1024).rounded(.up))) KiB"
    }

    /// `artifact.capture`: a new artifact, or a new version of `existing`, copied from a file of the project.
    static func captureBody(title: String, description: String, kind: String, path: String,
                            sessionId: String, taskId: String, existing: KnowledgeArtifact?) -> [String: JSONValue] {
        let sid = sessionId.trimmingCharacters(in: .whitespaces)
        let tid = taskId.trimmingCharacters(in: .whitespaces)
        let file = path.trimmingCharacters(in: .whitespaces)
        var source: [String: JSONValue] = ["type": "file", "value": .string(file)]
        if !sid.isEmpty { source["sessionId"] = .string(sid) }
        var a: [String: JSONValue] = [
            "title": .string(title.trimmingCharacters(in: .whitespaces)), "description": .string(description),
            "kind": .string(kind), "path": .string(file), "sessionId": .string(sid), "taskId": .string(tid),
            "source": .object(source),
        ]
        if let existing { a["id"] = .string(existing.id); a["revision"] = .number(Double(existing.revision)) }
        return ["action": "artifact.capture", "artifact": .object(a)]
    }

    /// The task a package may carry: its instructions and what its environment needs.
    struct TaskManifest: Equatable {
        var title = ""
        var instructions = ""
        var environment = ""
        /// One requirement per line.
        var requirements = ""
        var workflowId = ""
        var workflowVersion = ""

        /// Null without a title, as the web sends it.
        var json: JSONValue {
            guard !title.trimmingCharacters(in: .whitespaces).isEmpty else { return .null }
            var o: [String: JSONValue] = ["title": .string(title), "instructions": .string(instructions)]
            if !environment.isEmpty {
                let lines = requirements.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
                o["environment"] = ["name": .string(environment), "requirements": .array(lines.map(JSONValue.string))]
            }
            if !workflowId.isEmpty { o["workflow"] = ["id": .string(workflowId), "version": .string(workflowVersion)] }
            return .object(o)
        }
    }

    /// A package read from a file, checked as the web checks it before importing.
    struct Package: Equatable {
        var value: JSONValue
        var projectName: String
        var memories: Int
        var artifacts: Int
        var taskTitle: String?

        init(data: Data) throws {
            if data.count > maxPackageBytes { throw Problem(errorDescription: "Package exceeds 12 MiB.") }
            guard let v = try? JSONValue.parse(data), v["format"]?.string == "vertex-task-package", v["version"]?.int == 1 else {
                throw Problem(errorDescription: "Choose a Vertex task package version 1.")
            }
            value = v
            projectName = v["project"]?["name"]?.string ?? "unknown project"
            memories = v["memories"]?.array?.count ?? 0
            artifacts = v["artifacts"]?.array?.count ?? 0
            taskTitle = v["task"]?["title"]?.string
        }
    }

    /// Exports a package of the chosen memories and artifacts and writes it to a file to share.
    @MainActor static func exportPackage(_ rpc: RPCClient, projectId: String, memoryIds: [String], artifactIds: [String],
                                         includeData: Bool, reviewed: Bool, task: TaskManifest) async throws -> URL {
        let pkg: JSONValue
        #if DEBUG
        if Demo.isOn {
            pkg = ["format": "vertex-task-package", "version": 1, "project": ["name": "Infra"], "task": task.json,
                   "memories": .array(memoryIds.map { ["originalId": .string($0)] }), "artifacts": .array(artifactIds.map { ["originalId": .string($0)] })]
            return try write(pkg, name: "vertex-task-package.json")
        }
        #endif
        let body: JSONValue = [
            "projectId": .string(projectId), "memoryIds": .array(memoryIds.map(JSONValue.string)),
            "artifactIds": .array(artifactIds.map(JSONValue.string)), "includeData": .bool(includeData),
            "confirmReviewed": .bool(reviewed), "task": task.json,
        ]
        guard let p = try await rpc.http("POST", "api/project-memory/export", json: body, timeout: 120)["package"] else {
            throw HarnessError.badResponse("package")
        }
        pkg = p
        return try write(pkg, name: "vertex-task-package.json")
    }

    private static func write(_ v: JSONValue, name: String) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appending(path: "knowledge-export", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appending(path: name)
        try v.encoded().write(to: url, options: .atomic)
        return url
    }

    /// Everything the project knows as one Markdown file (memories, the brief, the artifact list).
    @MainActor static func markdown(_ rpc: RPCClient, projectId: String, projectName: String, brief: String) async throws -> URL {
        let name = (projectName.isEmpty ? "project" : projectName) + " knowledge.md"
        #if DEBUG
        if Demo.isOn {
            let dir = FileManager.default.temporaryDirectory.appending(path: "knowledge-export", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let url = dir.appending(path: name)
            try Data(brief.utf8).write(to: url, options: .atomic)
            return url
        }
        #endif
        return try await rpc.download("api/project-memory/markdown", query: ["projectId": projectId], filename: name, folder: "knowledge")
    }

    /// One version of an artifact, as a file.
    @MainActor static func download(_ rpc: RPCClient, projectId: String, artifact: KnowledgeArtifact, version: KnowledgeArtifact.Version) async throws -> URL {
        #if DEBUG
        if Demo.isOn {
            let dir = FileManager.default.temporaryDirectory.appending(path: "knowledge-export", directoryHint: .isDirectory)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let url = dir.appending(path: version.filename)
            try Data("# \(artifact.title)\n\n\(artifact.description)\n".utf8).write(to: url, options: .atomic)
            return url
        }
        #endif
        return try await rpc.download("api/project-memory/download",
                                      query: ["projectId": projectId, "artifactId": artifact.id, "versionId": version.id],
                                      filename: version.filename, folder: "knowledge-\(artifact.id)-\(version.number)", htmlIsSignIn: false)
    }
}

#if DEBUG
extension KnowledgeState {
    /// The demo's evidence library and Obsidian vault.
    mutating func addDemoEvidence() {
        func ago(_ minutes: Double) -> JSONValue { .number((Date().timeIntervalSince1970 - minutes * 60) * 1000) }
        artifacts = [
            ["id": "a1", "title": "CI run of the deploy", "description": "The checks of the last deploy, all green.", "kind": "report",
             "source": ["type": "file", "value": "reports/checks.md", "sessionId": "s4"], "sessionId": "s4", "revision": 2, "updatedAt": ago(45),
             "versions": [
                ["id": "a1v1", "number": 1, "filename": "checks.md", "size": 3120, "mime": "text/markdown", "createdAt": ago(3000),
                 "sha256": "4b9e2f1c7a3d5e8b0c6f9a2d4e7b1c3f5a8d0e2b4c6f8a1d3e5b7c9f0a2d4e6b"],
                ["id": "a1v2", "number": 2, "filename": "checks.md", "size": 3388, "mime": "text/markdown", "createdAt": ago(45),
                 "sha256": "7c1d3e5f9a2b4c6d8e0f1a3b5c7d9e2f4a6b8c0d1e3f5a7b9c2d4e6f8a0b1c3d"],
             ]],
            ["id": "a2", "title": "Proxy timeout patch", "description": "", "kind": "patch",
             "source": ["type": "file", "value": "patches/proxy-timeout.diff"], "revision": 1, "updatedAt": ago(2000),
             "importedFrom": ["project": "Vertex"],
             "versions": [["id": "a2v1", "number": 1, "filename": "proxy-timeout.diff", "size": 812, "mime": "text/x-diff", "available": false,
                           "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"]]],
        ].compactMap(KnowledgeArtifact.init)
        vaultConnected = true
        vaultId = "homelab"
        vaultConnector = "obsidian"
        vaultWaiting = 1
        vaultLastPath = "inbox/2026-12-20 Infra.md"
    }
}
#endif
